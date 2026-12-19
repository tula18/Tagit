-- Price Check (no-photo valuation) + Tagit Market waitlist.
-- Price Check skips Stage A entirely: item_cache comps (+ CompsAdapter on a miss) → deterministic Stage B.

-- 1. Catalog display names for autocomplete (scans and Price Check fill it on upsert; null = derive from key).
alter table public.item_cache add column if not exists display_title text check (char_length(display_title) <= 120);

drop function if exists public.item_cache_upsert(text, text, text, text, jsonb, app_currency, numeric, int);
create or replace function public.item_cache_upsert(
  p_key text, p_gtin text, p_category text, p_region text, p_comps jsonb,
  p_currency app_currency, p_median numeric, p_ttl_days int, p_title text default null
) returns void language sql security definer set search_path = public as $$
  insert into item_cache (normalized_key, gtin, category, region, comps_json, median_price, currency, sample_size, expires_at, created_at, display_title)
  values (p_key, p_gtin, p_category, p_region, p_comps, p_median, p_currency, jsonb_array_length(p_comps),
          now() + make_interval(days => p_ttl_days), now(), nullif(trim(p_title), ''))
  on conflict (normalized_key, region) do update set
    gtin = coalesce(excluded.gtin, item_cache.gtin),
    comps_json = excluded.comps_json,
    median_price = excluded.median_price,
    currency = excluded.currency,
    sample_size = excluded.sample_size,
    expires_at = excluded.expires_at,
    created_at = now(),
    display_title = coalesce(excluded.display_title, item_cache.display_title);
$$;

-- 2. Autocomplete: catalog items with enough comps (≥ 3) in the caller's market region.
--    Prefix matches on the display name first, then trigram word similarity on name or key.
--    Executable by signed-in users (guests included) and the service role only (grants below).
create or replace function public.price_check_suggest(p_q text, p_region text default null, p_limit int default 8)
returns table(key text, title text, category text, median_price numeric, currency app_currency, sample_size int)
language sql stable security definer set search_path = public, extensions as $$
  with q as (
    select trim(regexp_replace(lower(coalesce(p_q, '')), '[%_|\\-]+', ' ', 'g')) as q
  ), reg as (
    select coalesce(p_region, (select s.market_region from scan_quotas s where s.user_id = auth.uid()), 'IL') as r
  )
  select c.normalized_key, c.display_title, c.category, c.median_price, c.currency, c.sample_size
    from item_cache c, q, reg
   where char_length(q.q) >= 2
     and c.region = reg.r
     and c.sample_size >= 3
     and (lower(coalesce(c.display_title, '')) like '%' || q.q || '%'
          or c.normalized_key like '%' || q.q || '%'
          or word_similarity(q.q, c.normalized_key) >= 0.5
          or word_similarity(q.q, lower(coalesce(c.display_title, ''))) >= 0.5)
   order by (lower(coalesce(c.display_title, '')) like q.q || '%') desc,
            greatest(word_similarity(q.q, c.normalized_key), word_similarity(q.q, lower(coalesce(c.display_title, '')))) desc,
            c.sample_size desc
   limit least(greatest(coalesce(p_limit, 8), 1), 20);
$$;

-- 3. Daily metering. One row per distinct item checked per day; service role only (no RLS policies).
create table public.price_checks (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key text,
  day date not null,
  normalized_key text not null,
  region text not null check (region in ('IL','US')),
  condition text not null check (condition in ('like_new','good','fair')),
  asking_price numeric(12,2),
  verdict text check (verdict is null or verdict in ('steal','fair','overpriced')),
  created_at timestamptz not null default now()
);
create index price_checks_user_day_idx on public.price_checks (user_id, day);
create index price_checks_device_day_idx on public.price_checks (device_key, day) where device_key is not null;
alter table public.price_checks enable row level security;
revoke all on public.price_checks from anon, authenticated;

-- p_commit=false peeks (before any comps spend); p_commit=true records the check once a valuation exists.
-- Free users are counted per account AND per device, so a fresh guest account doesn't reset the day.
-- Re-checking an item already checked today is free.
create or replace function public.price_check_consume(
  p_user uuid, p_device text, p_key text, p_region text, p_condition text, p_asking numeric, p_verdict text,
  p_free_limit int, p_pro_limit int, p_commit boolean
) returns table(allowed boolean, pro boolean, used int, day_limit int, repeat boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_pro boolean;
  v_used int;
  v_repeat boolean;
  v_limit int;
  v_allowed boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('price_check:' || p_user::text, 0));
  select exists (
    select 1 from revenuecat_entitlements e
     where e.user_id = p_user and e.entitlement = 'pro'
       and e.status in ('trial','active','grace','billing_issue','cancelled')
       and (e.expires_at is null or e.expires_at > now())
  ) into v_pro;
  v_limit := case when v_pro then p_pro_limit else p_free_limit end;

  select count(distinct pc.normalized_key)::int, coalesce(bool_or(pc.normalized_key = p_key), false)
    into v_used, v_repeat
    from price_checks pc
   where pc.day = v_day
     and (pc.user_id = p_user or (not v_pro and p_device is not null and pc.device_key = p_device));

  v_allowed := v_repeat or v_used < v_limit;
  if p_commit and v_allowed then
    insert into price_checks (user_id, device_key, day, normalized_key, region, condition, asking_price, verdict)
    values (p_user, p_device, v_day, p_key, p_region, p_condition, p_asking, p_verdict);
    if not v_repeat then v_used := v_used + 1; end if;
  end if;
  return query select v_allowed, v_pro, v_used, v_limit, v_repeat;
end $$;

-- 4. Market waitlist (pre-Market teaser, ENABLE_MARKET_WAITLIST=true). Guests (anonymous auth users)
--    have a profile row too; the uid survives linking an Apple/Google account.
alter table public.profiles
  add column if not exists market_waitlist_opt_in boolean not null default false,
  add column if not exists market_waitlist_opt_in_at timestamptz;

create or replace function public.set_market_waitlist(p_opt_in boolean)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_at timestamptz;
begin
  if auth.uid() is null then raise exception 'unauthorized' using errcode = '42501'; end if;
  insert into profiles (id, market_waitlist_opt_in, market_waitlist_opt_in_at)
  values (auth.uid(), p_opt_in, case when p_opt_in then now() end)
  on conflict (id) do update set
    market_waitlist_opt_in = excluded.market_waitlist_opt_in,
    -- keep the first opt-in time when re-opting; clear it on opt-out
    market_waitlist_opt_in_at = case when excluded.market_waitlist_opt_in
                                     then coalesce(profiles.market_waitlist_opt_in_at, now()) end,
    updated_at = now()
  returning market_waitlist_opt_in_at into v_at;
  return v_at;
end $$;

revoke all on function
  public.item_cache_upsert(text, text, text, text, jsonb, app_currency, numeric, int, text),
  public.price_check_suggest(text, text, int),
  public.price_check_consume(uuid, text, text, text, text, numeric, text, int, int, boolean),
  public.set_market_waitlist(boolean)
from public, anon, authenticated;

grant execute on function
  public.item_cache_upsert(text, text, text, text, jsonb, app_currency, numeric, int, text),
  public.price_check_consume(uuid, text, text, text, text, numeric, text, int, int, boolean)
to service_role;

grant execute on function
  public.price_check_suggest(text, text, int),
  public.set_market_waitlist(boolean)
to authenticated, service_role;
