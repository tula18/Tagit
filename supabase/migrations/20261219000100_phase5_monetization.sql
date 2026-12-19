-- Phase 5: RevenueCat entitlements, 2-device Pro cap, AdMob SSV rewards, capped WhatsApp referrals and
-- account deletion. All logic runs for real against local Postgres; only the store/ad SDKs are mocked.
-- Every function here is service_role only unless granted to authenticated explicitly (my_referral).

-- 1. Ad-earned lite scans need their own balance (scan_quotas only counted views / grants).
alter table public.scan_quotas add column ad_lite_balance smallint not null default 0 check (ad_lite_balance >= 0);

-- 2. Referral code per profile (shared in the WhatsApp invite link; read-only for clients through the
--    existing column grants, which do not include referral_code).
create or replace function public.gen_referral_code() returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
    from generate_series(1, 8);
$$;
alter table public.profiles add column referral_code text unique default public.gen_referral_code()
  check (referral_code ~ '^[A-HJ-NP-Z2-9]{8}$');
update public.profiles set referral_code = public.gen_referral_code() where referral_code is null;
alter table public.profiles alter column referral_code set not null;

-- 3. Quota pick: unchanged order, plus (6b) ad lite balance after referral and before the paid pack.
--    Pro entitlement keeps working until expiry after CANCELLATION / BILLING_ISSUE; a cancelled trial
--    is still a trial (30-scan cap) until it expires.
create or replace function public.scan_quota_pick(p_user uuid, p_device_key text, p_consume boolean, p_allow_untrusted boolean)
returns table(source text, tier text) language plpgsql security definer set search_path = public as $$
declare
  q scan_quotas%rowtype;
  d device_quotas%rowtype;
  v_anon boolean;
  v_trusted boolean;
  v_pro_status text;
  v_trial boolean;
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

  select e.status, (e.status = 'trial' or coalesce(e.period_type, '') = 'trial') into v_pro_status, v_trial
    from revenuecat_entitlements e
   where e.user_id = p_user and e.entitlement = 'pro'
     and e.status in ('trial', 'active', 'grace', 'billing_issue', 'cancelled')
     and (e.expires_at is null or e.expires_at > now())
   limit 1;

  -- (2) Pro monthly allowance: 1–60 full, 61–100 lite, 101+ refused; trial capped at 30 (full).
  if v_pro_status is not null and v_trial then
    if q.trial_used < 30 and q.pro_used_month < 100 then
      if p_consume then update scan_quotas set trial_used = trial_used + 1, pro_used_month = pro_used_month + 1 where user_id = p_user; end if;
      return query select 'trial'::text, 'full'::text; return;
    end if;
  elsif v_pro_status is not null and q.pro_used_month < 100 then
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

  -- (6) Referral lite balance, (6b) ad-earned lite balance, (7) 5-scan pack (paid → full).
  if v_trusted and q.referral_lite_balance > 0 then
    if p_consume then update scan_quotas set referral_lite_balance = referral_lite_balance - 1 where user_id = p_user; end if;
    return query select 'referral'::text, 'lite'::text; return;
  end if;
  if v_trusted and q.ad_lite_balance > 0 then
    if p_consume then update scan_quotas set ad_lite_balance = ad_lite_balance - 1 where user_id = p_user; end if;
    return query select 'ad'::text, 'lite'::text; return;
  end if;
  if q.pack_balance > 0 then
    if p_consume then update scan_quotas set pack_balance = pack_balance - 1 where user_id = p_user; end if;
    return query select 'pack'::text, 'full'::text; return;
  end if;
  -- Exhausted: no row (→ 402 QUOTA_EXHAUSTED).
end $$;

-- 4. RevenueCat webhook event → entitlement / pack credit. Idempotent (rc_events_seen) and order-safe
--    (an event older than the stored last_event_ts_ms never overwrites newer state).
--    Returns: duplicate | unknown_user | stale | pack_credited | applied | ignored.
create or replace function public.rc_apply_event(
  p_event_id text, p_type text, p_app_user_id text, p_entitlement text, p_product_id text,
  p_period_type text, p_store text, p_expires_at timestamptz, p_event_ts_ms bigint, p_is_pack boolean
) returns text language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  v_status text;
  v_prev bigint;
begin
  insert into rc_events_seen (event_id, type, app_user_id) values (p_event_id, p_type, p_app_user_id)
    on conflict (event_id) do nothing;
  if not found then return 'duplicate'; end if;

  begin
    v_user := p_app_user_id::uuid;
  exception when invalid_text_representation then
    return 'unknown_user';
  end;
  if not exists (select 1 from auth.users where id = v_user) then return 'unknown_user'; end if;

  if p_type = 'NON_RENEWING_PURCHASE' then
    if not p_is_pack then return 'ignored'; end if;
    insert into scan_quotas (user_id) values (v_user) on conflict (user_id) do nothing;
    update scan_quotas set pack_balance = pack_balance + 5 where user_id = v_user;
    return 'pack_credited';
  end if;

  v_status := case p_type
    when 'INITIAL_PURCHASE' then case when lower(coalesce(p_period_type, '')) = 'trial' then 'trial' else 'active' end
    when 'RENEWAL' then 'active'
    when 'UNCANCELLATION' then case when lower(coalesce(p_period_type, '')) = 'trial' then 'trial' else 'active' end
    when 'PRODUCT_CHANGE' then 'active'
    when 'CANCELLATION' then 'cancelled'
    when 'BILLING_ISSUE' then 'billing_issue'
    when 'SUBSCRIPTION_PAUSED' then 'expired'
    when 'EXPIRATION' then 'expired'
    else null end;
  if v_status is null or p_entitlement is null then return 'ignored'; end if;

  select last_event_ts_ms into v_prev from revenuecat_entitlements
   where user_id = v_user and entitlement = p_entitlement for update;
  if v_prev is not null and p_event_ts_ms < v_prev then return 'stale'; end if;

  insert into revenuecat_entitlements as e
    (user_id, entitlement, product_id, status, expires_at, period_type, store, last_event_id, last_event_ts_ms, updated_at)
  values (v_user, p_entitlement, p_product_id, v_status, p_expires_at, lower(p_period_type), p_store, p_event_id, p_event_ts_ms, now())
  on conflict (user_id, entitlement) do update set
    product_id = coalesce(excluded.product_id, e.product_id),
    status = excluded.status,
    expires_at = coalesce(excluded.expires_at, e.expires_at),
    period_type = coalesce(excluded.period_type, e.period_type),
    store = coalesce(excluded.store, e.store),
    last_event_id = excluded.last_event_id,
    last_event_ts_ms = excluded.last_event_ts_ms,
    updated_at = now();
  return 'applied';
end $$;

-- REST v2 fallback result (webhook lag): only ever upgrades a missing/expired row to active.
create or replace function public.rc_apply_rest_fallback(p_user uuid, p_expires_at timestamptz)
returns void language sql security definer set search_path = public as $$
  insert into revenuecat_entitlements (user_id, entitlement, status, expires_at, last_event_id, last_event_ts_ms)
  values (p_user, 'pro', 'active', p_expires_at, 'rest_v2_fallback', 0)
  on conflict (user_id, entitlement) do update set status = 'active', expires_at = excluded.expires_at, updated_at = now()
   where revenuecat_entitlements.status in ('none', 'expired') or revenuecat_entitlements.expires_at <= now();
$$;

-- 5. Two-device Pro cap. touch → ok | limit (with the two active devices); replace → ok | swap_limit | not_found.
create or replace function public.pro_device_touch(p_user uuid, p_device_key text)
returns table(status text, devices jsonb) language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform 1 from auth.users where id = p_user for update;  -- serialise concurrent touches per user
  update pro_devices set last_seen = now() where user_id = p_user and device_key = p_device_key and revoked_at is null;
  if found then return query select 'ok'::text, null::jsonb; return; end if;
  select count(*) into n from pro_devices where user_id = p_user and revoked_at is null;
  if n < 2 then
    insert into pro_devices (user_id, device_key) values (p_user, p_device_key)
      on conflict (user_id, device_key) do update set revoked_at = null, last_seen = now();
    return query select 'ok'::text, null::jsonb; return;
  end if;
  return query select 'limit'::text, coalesce(jsonb_agg(jsonb_build_object(
      'device_id', left(p.device_key, 12), 'platform', dq.platform, 'first_seen', p.first_seen, 'last_seen', p.last_seen
    ) order by p.last_seen desc), '[]'::jsonb)
    from pro_devices p left join device_quotas dq on dq.device_key = p.device_key
   where p.user_id = p_user and p.revoked_at is null;
end $$;

create or replace function public.pro_device_replace(p_user uuid, p_new_device_key text, p_old_device_id text)
returns text language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  perform 1 from auth.users where id = p_user for update;
  if exists (select 1 from pro_devices where user_id = p_user and revoked_at > now() - interval '30 days') then
    return 'swap_limit';
  end if;
  select device_key into v_old from pro_devices
   where user_id = p_user and revoked_at is null and left(device_key, 12) = p_old_device_id and device_key <> p_new_device_key;
  if v_old is null then return 'not_found'; end if;
  update pro_devices set revoked_at = now() where user_id = p_user and device_key = v_old;
  insert into pro_devices (user_id, device_key) values (p_user, p_new_device_key)
    on conflict (user_id, device_key) do update set revoked_at = null, last_seen = now();
  return 'ok';
end $$;

-- 6. Rewarded-ad session nonce (30-min TTL, purpose ad_session) and the SSV reward.
create or replace function public.ad_session_issue(p_user uuid, p_device_key text)
returns table(ad_session text, expires_at timestamptz) language plpgsql security definer set search_path = public as $$
declare v_nonce text := replace(gen_random_uuid()::text, '-', '');
begin
  insert into attestation_nonces (nonce, purpose, user_id, device_key, expires_at)
  values (v_nonce, 'ad_session', p_user, p_device_key, now() + interval '30 minutes');
  return query select v_nonce, now() + interval '30 minutes';
end $$;

-- Returns: duplicate | bad_session | capped | counted | granted, with the month's counters.
create or replace function public.ad_reward_apply(p_transaction_id text, p_user uuid, p_ad_session text, p_rewarded_at timestamptz)
returns table(status text, ad_views int, ad_scans int, views_per_scan int) language plpgsql security definer set search_path = public as $$
declare
  q scan_quotas%rowtype;
  v_per int;
  v_month date := date_trunc('month', now())::date;
begin
  if exists (select 1 from ad_rewards where transaction_id = p_transaction_id) then
    select * into q from scan_quotas where user_id = p_user;
    return query select 'duplicate'::text, coalesce(q.ad_views_month, 0)::int, coalesce(q.ad_scans_month, 0)::int,
      case when coalesce(q.market_region, 'IL') = 'IL' then 2 else 1 end; return;
  end if;

  update attestation_nonces set used_at = now()
   where nonce = p_ad_session and purpose = 'ad_session' and user_id = p_user and used_at is null and expires_at > now();
  if not found then return query select 'bad_session'::text, 0, 0, 0; return; end if;

  insert into ad_rewards (transaction_id, user_id, ad_session, rewarded_at) values (p_transaction_id, p_user, p_ad_session, p_rewarded_at);

  insert into scan_quotas (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into q from scan_quotas where user_id = p_user for update;
  if q.month <> v_month then
    update scan_quotas set month = v_month, monthly_free_used = 0, ad_views_month = 0, ad_scans_month = 0, pro_used_month = 0
     where user_id = p_user returning * into q;
  end if;
  v_per := case when q.market_region = 'IL' then 2 else 1 end;  -- IL: 2 views = 1 lite scan; US/OTHER: 1 view

  if q.ad_scans_month >= 2 then
    return query select 'capped'::text, q.ad_views_month::int, q.ad_scans_month::int, v_per; return;
  end if;
  update scan_quotas set ad_views_month = ad_views_month + 1 where user_id = p_user returning * into q;
  if q.ad_views_month >= (q.ad_scans_month + 1) * v_per then
    update scan_quotas set ad_scans_month = ad_scans_month + 1, ad_lite_balance = ad_lite_balance + 1
     where user_id = p_user returning * into q;
    return query select 'granted'::text, q.ad_views_month::int, q.ad_scans_month::int, v_per; return;
  end if;
  return query select 'counted'::text, q.ad_views_month::int, q.ad_scans_month::int, v_per;
end $$;

-- 7. Capped WhatsApp referral. claim → pending (or a rejection reason, nothing stored); the reward
--    unlocks on the referee's first counted, sellable (non-junk) scan.
create or replace function public.referral_rewarded_this_month(p_referrer uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from referrals
   where referrer_id = p_referrer and status = 'rewarded' and rewarded_at >= date_trunc('month', now());
$$;

create or replace function public.referral_qualify(p_referee uuid, p_scan uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  r referrals%rowtype;
  s scans%rowtype;
begin
  select * into r from referrals where referee_id = p_referee and status = 'pending' for update;
  if not found then return 'no_pending'; end if;
  select * into s from scans where id = p_scan and user_id = p_referee;
  if not found or not s.counted or s.status <> 'complete' or coalesce((s.stage_a_json ->> 'is_sellable_item')::boolean, false) is not true then
    return 'not_qualifying';
  end if;
  perform 1 from auth.users where id = r.referrer_id for update;  -- serialise the monthly cap per referrer
  if referral_rewarded_this_month(r.referrer_id) >= 3 then
    update referrals set status = 'rejected', reject_reason = 'referrer_monthly_cap', qualifying_scan_id = p_scan where id = r.id;
    return 'referrer_monthly_cap';
  end if;
  update referrals set status = 'rewarded', qualifying_scan_id = p_scan, rewarded_at = now() where id = r.id;
  insert into scan_quotas (user_id) values (r.referrer_id), (r.referee_id) on conflict (user_id) do nothing;
  update scan_quotas set referral_lite_balance = referral_lite_balance + 2 where user_id in (r.referrer_id, r.referee_id);
  return 'rewarded';
end $$;

-- Returns (status, reason): pending | rewarded | rejected with reason.
create or replace function public.referral_claim(p_referee uuid, p_code text, p_device_key text, p_ip_bucket text)
returns table(status text, reason text) language plpgsql security definer set search_path = public as $$
declare
  v_referrer uuid;
  v_anon boolean;
  v_created timestamptz;
  v_trust text;
  v_scan uuid;
  v_result text;
begin
  select id into v_referrer from profiles where referral_code = upper(trim(p_code));
  if v_referrer is null then return query select 'rejected'::text, 'unknown_code'::text; return; end if;
  if v_referrer = p_referee then return query select 'rejected'::text, 'self_referral'::text; return; end if;

  select coalesce(u.is_anonymous, false), u.created_at into v_anon, v_created from auth.users u where u.id = p_referee;
  if v_anon then return query select 'rejected'::text, 'account_required'::text; return; end if;
  if v_created < now() - interval '7 days' then return query select 'rejected'::text, 'not_new_account'::text; return; end if;

  select trust into v_trust from device_quotas where device_key = p_device_key;
  if v_trust is distinct from 'attested' then return query select 'rejected'::text, 'device_not_attested'::text; return; end if;
  if exists (select 1 from referrals where referee_id = p_referee) then return query select 'rejected'::text, 'already_claimed'::text; return; end if;
  if exists (select 1 from referrals where referee_device_key = p_device_key) then return query select 'rejected'::text, 'device_already_used'::text; return; end if;
  if exists (select 1 from user_devices where user_id = v_referrer and device_key = p_device_key) then
    return query select 'rejected'::text, 'referrer_device'::text; return;
  end if;
  if referral_rewarded_this_month(v_referrer) >= 3 then return query select 'rejected'::text, 'referrer_monthly_cap'::text; return; end if;

  insert into referrals (referrer_id, referee_id, referee_device_key, ip_bucket) values (v_referrer, p_referee, p_device_key, p_ip_bucket);

  -- A referee who already finished a real scan (e.g. as a guest before signing up) qualifies now.
  select sc.id into v_scan from scans sc
   where sc.user_id = p_referee and sc.counted and sc.status = 'complete' and coalesce((sc.stage_a_json ->> 'is_sellable_item')::boolean, false)
   order by sc.created_at limit 1;
  if v_scan is not null then
    v_result := referral_qualify(p_referee, v_scan);
    if v_result = 'rewarded' then return query select 'rewarded'::text, null::text; return; end if;
    return query select 'rejected'::text, v_result; return;
  end if;
  return query select 'pending'::text, null::text;
end $$;

create or replace function public.scans_referral_qualify_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.counted and not old.counted then perform referral_qualify(new.user_id, new.id); end if;
  return new;
end $$;
create trigger scans_referral_qualify after update of counted on public.scans
  for each row execute function public.scans_referral_qualify_trigger();

-- Client view of its own referral state (paywall row: code + "n/3 this month").
create or replace function public.my_referral()
returns table(referral_code text, rewarded_this_month int, monthly_cap int, pending int)
language sql stable security definer set search_path = public as $$
  select p.referral_code, referral_rewarded_this_month(p.id), 3,
         (select count(*)::int from referrals r where r.referrer_id = p.id and r.status = 'pending')
    from profiles p where p.id = auth.uid();
$$;

-- Client view of its own plan + balances (paywall, Settings "Pro status"). Month counters read as 0
-- once the month rolled over (the reset itself happens on the next quota pick / ad reward).
create or replace function public.my_billing()
returns table(pro_status text, period_type text, product_id text, expires_at timestamptz, pack_balance int,
              referral_lite_balance int, ad_lite_balance int, ad_views_month int, ad_scans_month int, market_region text)
language sql stable security definer set search_path = public as $$
  select
    case when e.status in ('trial','active','grace','billing_issue','cancelled') and (e.expires_at is null or e.expires_at > now())
         then e.status else 'none' end,
    e.period_type, e.product_id, e.expires_at,
    coalesce(q.pack_balance, 0)::int, coalesce(q.referral_lite_balance, 0)::int, coalesce(q.ad_lite_balance, 0)::int,
    case when q.month = date_trunc('month', now())::date then q.ad_views_month else 0 end::int,
    case when q.month = date_trunc('month', now())::date then q.ad_scans_month else 0 end::int,
    coalesce(q.market_region, 'IL')
  from (select auth.uid() as uid) me
  left join revenuecat_entitlements e on e.user_id = me.uid and e.entitlement = 'pro'
  left join scan_quotas q on q.user_id = me.uid
  where me.uid is not null;
$$;

-- 8. Account deletion: listings are deleted first and their ids returned, so the Edge Function can wipe
--    public-listings/{id}/ even if the auth delete later fails. auth.admin.deleteUser then cascades the rest.
create or replace function public.account_delete_listings(p_user uuid)
returns table(listing_id uuid) language sql security definer set search_path = public as $$
  delete from listings where user_id = p_user returning id;
$$;

revoke all on function
  public.gen_referral_code(),
  public.scan_quota_pick(uuid, text, boolean, boolean),
  public.rc_apply_event(text, text, text, text, text, text, text, timestamptz, bigint, boolean),
  public.rc_apply_rest_fallback(uuid, timestamptz),
  public.pro_device_touch(uuid, text),
  public.pro_device_replace(uuid, text, text),
  public.ad_session_issue(uuid, text),
  public.ad_reward_apply(text, uuid, text, timestamptz),
  public.referral_rewarded_this_month(uuid),
  public.referral_qualify(uuid, uuid),
  public.referral_claim(uuid, text, text, text),
  public.scans_referral_qualify_trigger(),
  public.account_delete_listings(uuid),
  public.my_referral(),
  public.my_billing()
from public, anon, authenticated;
grant execute on function
  public.scan_quota_pick(uuid, text, boolean, boolean),
  public.rc_apply_event(text, text, text, text, text, text, text, timestamptz, bigint, boolean),
  public.rc_apply_rest_fallback(uuid, timestamptz),
  public.pro_device_touch(uuid, text),
  public.pro_device_replace(uuid, text, text),
  public.ad_session_issue(uuid, text),
  public.ad_reward_apply(text, uuid, text, timestamptz),
  public.referral_rewarded_this_month(uuid),
  public.referral_qualify(uuid, uuid),
  public.referral_claim(uuid, text, text, text),
  public.account_delete_listings(uuid)
to service_role;
grant execute on function public.my_referral(), public.my_billing() to authenticated;
