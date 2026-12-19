-- Phase 3 (additive): scan pipeline support — 30-day repeat-photo dedupe, L1 item_cache lookup/upsert
-- (exact / GTIN / pg_trgm ≥ 0.6 within cat|brand), first-party Tagit sold comps, daily FX, and the
-- atomic quota pick/consume used by scan-identify (peek) and scan-valuate (consume, spec §8.1 order).
-- All SECURITY DEFINER, service_role only.

-- 1. Scan columns: Photo 1 dHash (signed 64-bit) for the repeat gate.
alter table public.scans add column front_dhash bigint;
create index scans_user_dhash_idx on public.scans (user_id, created_at desc) where front_dhash is not null;

create or replace function public.find_repeat_scan(p_user uuid, p_dhash bigint, p_max int default 4)
returns uuid language sql stable security definer set search_path = public as $$
  select id from scans
   where user_id = p_user
     and front_dhash is not null
     and created_at > now() - interval '30 days'
     and stage_a_json is not null
     and status in ('awaiting_answers', 'complete')
     and bit_count((front_dhash # p_dhash)::bit(64)) <= p_max
   order by created_at desc
   limit 1;
$$;

-- 2. Daily FX table (ILS per USD). Seeded with a dev constant; beta refreshes it (ASSUMPTIONS.md).
create table public.fx_rates (
  day date primary key,
  ils_per_usd numeric(8,4) not null check (ils_per_usd > 0),
  source text not null default 'seed'
);
alter table public.fx_rates enable row level security;
revoke all on public.fx_rates from anon, authenticated;
insert into public.fx_rates (day, ils_per_usd, source) values ('2026-12-01', 3.39, 'seed');

create or replace function public.fx_ils_per_usd()
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select ils_per_usd from fx_rates order by day desc limit 1), 3.39);
$$;

-- 3. L1 comps cache.
create or replace function public.item_cache_lookup(p_key text, p_gtin text, p_region text)
returns table(normalized_key text, comps_json jsonb, expires_at timestamptz, created_at timestamptz, match text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_prefix text := split_part(p_key, '|', 1) || '|' || split_part(p_key, '|', 2) || '|';
begin
  return query
    select c.normalized_key, c.comps_json, c.expires_at, c.created_at, 'exact'::text
      from item_cache c where c.normalized_key = p_key and c.region = p_region;
  if found then return; end if;

  if p_gtin is not null then
    return query
      select c.normalized_key, c.comps_json, c.expires_at, c.created_at, 'gtin'::text
        from item_cache c where c.gtin = p_gtin and c.region = p_region
       order by c.created_at desc limit 1;
    if found then return; end if;
  end if;

  return query
    select c.normalized_key, c.comps_json, c.expires_at, c.created_at, 'trgm'::text
      from item_cache c
     where c.region = p_region
       and c.normalized_key like v_prefix || '%'
       and similarity(c.normalized_key, p_key) >= 0.6
     order by similarity(c.normalized_key, p_key) desc, c.created_at desc
     limit 1;
end $$;

create or replace function public.item_cache_upsert(
  p_key text, p_gtin text, p_category text, p_region text, p_comps jsonb,
  p_currency app_currency, p_median numeric, p_ttl_days int
) returns void language sql security definer set search_path = public as $$
  insert into item_cache (normalized_key, gtin, category, region, comps_json, median_price, currency, sample_size, expires_at, created_at)
  values (p_key, p_gtin, p_category, p_region, p_comps, p_median, p_currency, jsonb_array_length(p_comps),
          now() + make_interval(days => p_ttl_days), now())
  on conflict (normalized_key, region) do update set
    gtin = coalesce(excluded.gtin, item_cache.gtin),
    comps_json = excluded.comps_json,
    median_price = excluded.median_price,
    currency = excluded.currency,
    sample_size = excluded.sample_size,
    expires_at = excluded.expires_at,
    created_at = now();
$$;

-- 4. First-party Tagit Market sold comps (weight 1.3 in Stage B).
create or replace function public.tagit_sold_comps(p_key text, p_currency app_currency)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', 'tagit', 'kind', 'tagit_sold', 'title', l.title, 'price', l.sold_price,
           'shipping', 0, 'currency', l.currency, 'condition', l.snap_condition,
           'observedAt', to_char(l.sold_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'url', null)
         order by l.sold_at desc), '[]'::jsonb)
    from listings l join scans s on s.id = l.scan_id
   where l.status = 'sold' and l.sold_price is not null and l.sold_at > now() - interval '120 days'
     and l.currency = p_currency
     and s.stage_a_json->>'canonical_key' = p_key;
$$;

-- 5. Quota pick (spec §8.1 deduction order). p_consume=false peeks (identify), true deducts (valuate).
--    Free / guest / referral sources need a trusted device (attested or unverified) unless the caller
--    is allow-listed (App Review); Pro and packs are paid and never trust-gated (§9 governing rule).
create or replace function public.scan_quota_pick(p_user uuid, p_device_key text, p_consume boolean, p_allow_untrusted boolean)
returns table(source text, tier text) language plpgsql security definer set search_path = public as $$
declare
  q scan_quotas%rowtype;
  d device_quotas%rowtype;
  v_anon boolean;
  v_trusted boolean;
  v_pro_status text;
  v_month date := date_trunc('month', now())::date;
begin
  select coalesce(u.is_anonymous, false) into v_anon from auth.users u where u.id = p_user;
  if not found then raise exception 'unknown_user'; end if;

  insert into scan_quotas (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into q from scan_quotas where user_id = p_user for update;
  if q.month <> v_month then
    update scan_quotas set month = v_month, monthly_free_used = 0, ad_views_month = 0, ad_scans_month = 0, pro_used_month = 0
     where user_id = p_user returning * into q;
  end if;

  if p_device_key is not null then
    select * into d from device_quotas where device_key = p_device_key for update;
  end if;
  v_trusted := p_allow_untrusted or (d.device_key is not null and d.trust in ('attested', 'unverified'));

  select e.status into v_pro_status from revenuecat_entitlements e
   where e.user_id = p_user and e.entitlement = 'pro'
     and e.status in ('trial', 'active', 'grace', 'billing_issue')
     and (e.expires_at is null or e.expires_at > now())
   limit 1;

  -- (2) Pro monthly allowance: 1–60 full, 61–100 lite, 101+ refused; trial capped at 30 (full).
  if v_pro_status = 'trial' and q.trial_used < 30 and q.pro_used_month < 100 then
    if p_consume then update scan_quotas set trial_used = trial_used + 1, pro_used_month = pro_used_month + 1 where user_id = p_user; end if;
    return query select 'trial'::text, 'full'::text; return;
  elsif v_pro_status is not null and v_pro_status <> 'trial' and q.pro_used_month < 100 then
    if p_consume then update scan_quotas set pro_used_month = pro_used_month + 1 where user_id = p_user; end if;
    return query select 'pro'::text, case when q.pro_used_month < 60 then 'full' else 'lite' end; return;
  end if;

  -- (3) Guest scan: anonymous, device-bound, once per device.
  if v_anon and v_trusted and d.device_key is not null and not d.guest_scan_used then
    if p_consume then update device_quotas set guest_scan_used = true, last_seen_at = now() where device_key = d.device_key; end if;
    return query select 'guest'::text, 'lite'::text; return;
  end if;

  -- (4) Lifetime free (device-bound, survives reinstall via DeviceCheck bit) and (5) monthly free.
  if not v_anon and v_trusted and d.device_key is not null and d.lifetime_free_used < 3 and not coalesce(d.free_consumed_bit, false) then
    if p_consume then update device_quotas set lifetime_free_used = lifetime_free_used + 1, last_seen_at = now() where device_key = d.device_key; end if;
    return query select 'lifetime_free'::text, 'lite'::text; return;
  end if;
  if not v_anon and v_trusted and q.monthly_free_used < 1 then
    if p_consume then update scan_quotas set monthly_free_used = monthly_free_used + 1 where user_id = p_user; end if;
    return query select 'monthly_free'::text, 'lite'::text; return;
  end if;

  -- (6) Referral lite balance, (7) 5-scan pack (paid → full).
  if v_trusted and q.referral_lite_balance > 0 then
    if p_consume then update scan_quotas set referral_lite_balance = referral_lite_balance - 1 where user_id = p_user; end if;
    return query select 'referral'::text, 'lite'::text; return;
  end if;
  if q.pack_balance > 0 then
    if p_consume then update scan_quotas set pack_balance = pack_balance - 1 where user_id = p_user; end if;
    return query select 'pack'::text, 'full'::text; return;
  end if;
  -- Exhausted: no row (→ 402 QUOTA_EXHAUSTED).
end $$;

-- 6. Atomic, idempotent valuation commit: quota is consumed in the SAME transaction that marks the
--    scan counted and stores the result. A scan that failed Stage A can never reach here, so it is
--    never counted (automatic credit refund). Re-valuating a counted scan never charges again.
create or replace function public.finalize_scan_valuation(
  p_scan uuid, p_user uuid, p_device_key text, p_allow_untrusted boolean,
  p_answers jsonb, p_comps jsonb, p_valuation jsonb, p_listing_copy jsonb, p_confidence smallint
) returns table(source text, tier text, charged boolean) language plpgsql security definer set search_path = public as $$
declare
  s scans%rowtype;
  v_source text;
  v_tier text;
begin
  select * into s from scans where id = p_scan and user_id = p_user for update;
  if not found then raise exception 'scan_not_found'; end if;
  if s.status not in ('awaiting_answers', 'complete') then raise exception 'scan_not_ready'; end if;

  if s.counted then
    v_source := s.quota_source; v_tier := s.scan_tier;
  else
    select pk.source, pk.tier into v_source, v_tier from scan_quota_pick(p_user, coalesce(p_device_key, s.device_key), true, p_allow_untrusted) pk;
    if v_source is null then raise exception 'quota_exhausted'; end if;
  end if;

  update scans set
    status = 'complete',
    counted = true,
    quota_source = v_source,
    scan_tier = v_tier,
    answers_json = p_answers,
    comps_json = p_comps,
    valuation_json = p_valuation,
    listing_copy_json = p_listing_copy,
    confidence_score = p_confidence
   where id = p_scan;

  return query select v_source, v_tier, not s.counted;
end $$;

revoke all on function
  public.find_repeat_scan(uuid, bigint, int),
  public.fx_ils_per_usd(),
  public.item_cache_lookup(text, text, text),
  public.item_cache_upsert(text, text, text, text, jsonb, app_currency, numeric, int),
  public.tagit_sold_comps(text, app_currency),
  public.scan_quota_pick(uuid, text, boolean, boolean),
  public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint)
from public, anon, authenticated;
grant execute on function
  public.find_repeat_scan(uuid, bigint, int),
  public.fx_ils_per_usd(),
  public.item_cache_lookup(text, text, text),
  public.item_cache_upsert(text, text, text, text, jsonb, app_currency, numeric, int),
  public.tagit_sold_comps(text, app_currency),
  public.scan_quota_pick(uuid, text, boolean, boolean),
  public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint)
to service_role;
grant select, insert, update on public.fx_rates to service_role;

-- 7. Expired cache rows beyond the 2× TTL stale window are useless: prune nightly.
select cron.schedule('item-cache-gc', '41 3 * * *',
  $$delete from public.item_cache where expires_at < now() - interval '45 days'$$);

-- 8. Declared sha256 per upload grant: /scan-identify re-hashes the stored object against the LATEST
--    grant for that slot (presigned URLs are not single-use, spec §6.2 step 5).
alter table public.upload_grants add column sha256_hex text check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$');

create or replace function public.grant_upload_url(p_user_id uuid, p_scan_id uuid, p_slot text, p_max int, p_sha256 text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_scan_id::text, 0));
  if exists (select 1 from upload_grants where scan_id = p_scan_id and user_id <> p_user_id) then
    return false;
  end if;
  select count(*) into n from upload_grants where scan_id = p_scan_id;
  if n >= p_max then
    return false;
  end if;
  insert into upload_grants (scan_id, user_id, slot, sha256_hex) values (p_scan_id, p_user_id, p_slot, p_sha256);
  return true;
end $$;

create or replace function public.upload_grant_hashes(p_user_id uuid, p_scan_id uuid)
returns table(slot text, sha256_hex text) language sql stable security definer set search_path = public as $$
  select distinct on (g.slot) g.slot, g.sha256_hex
    from upload_grants g
   where g.scan_id = p_scan_id and g.user_id = p_user_id
   order by g.slot, g.issued_at desc, g.id desc;
$$;

revoke all on function public.grant_upload_url(uuid, uuid, text, int, text), public.upload_grant_hashes(uuid, uuid) from public, anon, authenticated;
grant execute on function public.grant_upload_url(uuid, uuid, text, int, text), public.upload_grant_hashes(uuid, uuid) to service_role;
