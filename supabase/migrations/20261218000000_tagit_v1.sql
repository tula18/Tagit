-- Tagit v1 — reconciled production schema, RLS, triggers, RPCs, pg_cron (spec §5).
-- Compatibility adjustment (logged in ASSUMPTIONS.md): postgis and pg_trgm are installed into
-- Supabase's `extensions` schema (on every role's search_path) instead of `public`, so PostGIS's
-- `spatial_ref_sys` table is never exposed to anon/authenticated through the public API.
create extension if not exists postgis with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pg_cron;

create type app_locale as enum ('he','en');
create type app_currency as enum ('ILS','USD');
create type listing_status as enum ('draft','active','sold','expired','removed');
create type moderation_status as enum ('pending','approved','rejected','hidden_auto');
create type price_badge as enum ('great_deal','fair','none');

-- 1. User Profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 40),
  whatsapp_e164 text check (whatsapp_e164 is null or whatsapp_e164 ~ '^\+[1-9]\d{7,14}$'),
  city text,
  location geography(Point, 4326),
  locale app_locale not null default 'he',
  currency app_currency not null default 'ILS',
  role text not null default 'user' check (role in ('user','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Reinstall-Resistant Device Quotas & Attestation State (Service-Role Only)
create table public.device_quotas (
  device_key text primary key,
  platform text not null check (platform in ('ios','android')),
  trust text not null default 'unverified' check (trust in ('attested','unverified','failed','flagged')),
  guest_scan_used boolean not null default false,
  lifetime_free_used smallint not null default 0 check (lifetime_free_used between 0 and 3),
  free_consumed_bit boolean,
  bits_month text,
  first_user_id uuid references auth.users(id) on delete set null,
  used_phone_resets smallint not null default 0,
  abuse_strikes smallint not null default 0,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table public.user_devices (
  user_id uuid references auth.users(id) on delete cascade,
  device_key text references public.device_quotas(device_key) on delete cascade,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, device_key)
);
create index user_devices_device_idx on public.user_devices (device_key);

create table public.attestation_nonces (
  nonce text primary key,
  purpose text not null check (purpose in ('attest','assert','capture','ad_session')),
  user_id uuid,
  device_key text,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  used_at timestamptz
);

create table public.app_attest_keys (
  key_id text primary key,
  device_key text not null references public.device_quotas(device_key) on delete cascade,
  public_key_pem text not null,
  sign_count bigint not null default 0,
  receipt bytea,
  risk_metric int,
  created_at timestamptz not null default now()
);

-- 3. Monthly Quotas, RevenueCat Entitlements, AdMob SSV & Referrals
create table public.scan_quotas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  month date not null default date_trunc('month', now())::date,
  monthly_free_used smallint not null default 0 check (monthly_free_used between 0 and 1),
  ad_views_month smallint not null default 0,
  ad_scans_month smallint not null default 0 check (ad_scans_month between 0 and 2),
  referral_lite_balance smallint not null default 0 check (referral_lite_balance >= 0),
  pack_balance smallint not null default 0 check (pack_balance >= 0),
  pro_used_month smallint not null default 0 check (pro_used_month between 0 and 100),
  trial_used smallint not null default 0 check (trial_used between 0 and 30),
  market_region text not null default 'IL' check (market_region in ('IL','US','OTHER'))
);

create table public.revenuecat_entitlements (
  user_id uuid references auth.users(id) on delete cascade,
  entitlement text not null,
  product_id text,
  status text not null default 'none' check (status in ('none','trial','active','grace','billing_issue','cancelled','expired')),
  expires_at timestamptz,
  period_type text,
  store text,
  is_family_share boolean not null default false,
  last_event_id text not null,
  last_event_ts_ms bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, entitlement)
);

create table public.rc_events_seen (
  event_id text primary key,
  type text not null,
  app_user_id text not null,
  seen_at timestamptz not null default now()
);

create table public.pro_devices (
  user_id uuid references auth.users(id) on delete cascade,
  device_key text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (user_id, device_key)
);

create table public.ad_rewards (
  transaction_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  ad_session text not null,
  rewarded_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.referrals (
  id bigint generated always as identity primary key,
  referrer_id uuid not null references auth.users(id) on delete cascade,
  referee_id uuid not null unique references auth.users(id) on delete cascade,
  referee_device_key text not null unique,
  status text not null default 'pending' check (status in ('pending','qualified','rewarded','rejected','review')),
  reject_reason text,
  qualifying_scan_id uuid,
  ip_bucket text,
  asn int,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (referrer_id <> referee_id)
);
create index referrals_referrer_created_idx on public.referrals (referrer_id, created_at desc);

-- 4. Postgres Sliding-Window Rate Limits & Service Tokens
create table public.rate_limits (
  key text not null,
  bucket bigint not null,
  count int not null default 0,
  primary key (key, bucket)
);

create table public.service_tokens (
  id text primary key,
  token text not null,
  expires_at timestamptz not null
);

-- 5. Shared L1 Comps Cache (Condition-Agnostic Key for 3x Hit Rate)
create table public.item_cache (
  id bigint generated always as identity primary key,
  normalized_key text not null,
  gtin text,
  category text not null,
  region text not null check (region in ('IL','US')),
  comps_json jsonb not null,
  median_price numeric(12,2),
  currency app_currency not null,
  sample_size int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (normalized_key, region)
);
create index item_cache_key_trgm on public.item_cache using gin (normalized_key gin_trgm_ops);
create index item_cache_gtin_idx on public.item_cache (gtin) where gtin is not null;

-- 6. Scans & 64-bit Band-Indexed Perceptual Photo Hashes
create table public.scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key text,
  status text not null default 'identifying'
    check (status in ('identifying','awaiting_answers','valuating','complete','failed','rejected')),
  scan_tier text not null default 'lite' check (scan_tier in ('full','lite')),
  photo_paths text[] not null,
  provenance_json jsonb,
  stage_a_json jsonb,
  answers_json jsonb,
  comps_json jsonb,
  valuation_json jsonb,
  listing_copy_json jsonb,
  confidence_score smallint check (confidence_score between 0 and 100),
  currency app_currency not null,
  region text not null check (region in ('IL','US')),
  model_versions jsonb,
  counted boolean not null default false,
  quota_source text,
  in_vault boolean not null default false,
  unsafe_delete_at timestamptz,
  user_feedback jsonb,
  created_at timestamptz not null default now()
);
create index scans_user_created_idx on public.scans (user_id, created_at desc);

create table public.photo_hashes (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  scan_id uuid references public.scans(id) on delete cascade,
  listing_id uuid,
  dhash bigint not null,
  b0 int generated always as ((dhash >> 48) & 65535) stored,
  b1 int generated always as ((dhash >> 32) & 65535) stored,
  b2 int generated always as ((dhash >> 16) & 65535) stored,
  b3 int generated always as (dhash & 65535) stored,
  created_at timestamptz not null default now()
);
create index photo_hashes_b0_idx on public.photo_hashes (b0);
create index photo_hashes_b1_idx on public.photo_hashes (b1);
create index photo_hashes_b2_idx on public.photo_hashes (b2);
create index photo_hashes_b3_idx on public.photo_hashes (b3);
create index photo_hashes_owner_idx on public.photo_hashes (owner_id, created_at desc);

-- 7. Tagit Market Listings (Immutable Scan Snapshot + Server-Computed Deal Badge)
create table public.listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scan_id uuid not null references public.scans(id) on delete restrict,
  snap_brand text,
  snap_model text,
  snap_category text not null,
  snap_condition text not null,
  snap_p25 numeric(12,2) not null,
  snap_median numeric(12,2) not null,
  snap_p75 numeric(12,2) not null,
  snap_comps_hash text not null,
  snap_badge_eligible boolean not null default false,
  snap_live_verified boolean not null default false,
  title text not null check (char_length(title) between 3 and 80),
  description text not null check (char_length(description) <= 1500),
  asking_price numeric(12,2) not null check (asking_price > 0),
  currency app_currency not null,
  fair_price_badge price_badge not null default 'none',
  city text not null,
  location geography(Point, 4326) not null,
  photo_paths text[] not null check (cardinality(photo_paths) between 1 and 6),
  status listing_status not null default 'active',
  moderation_status moderation_status not null default 'pending',
  broker_score smallint not null default 0,
  hidden_at timestamptz,
  auto_restore_at timestamptz,
  cross_posted_platforms text[] not null default '{}',
  sold_price numeric(12,2),
  sold_at timestamptz,
  expires_at timestamptz not null default (now() + interval '30 days'),
  created_at timestamptz not null default now()
);
create index listings_geo_idx on public.listings using gist (location);
create index listings_feed_idx on public.listings (status, moderation_status, created_at desc);
create index listings_title_trgm_idx on public.listings using gin (title gin_trgm_ops);
create index listings_user_active_idx on public.listings (user_id, status);

create or replace function public.enforce_listing_snapshot_and_badge()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.scan_id is distinct from old.scan_id
       or new.snap_brand is distinct from old.snap_brand
       or new.snap_model is distinct from old.snap_model
       or new.snap_category is distinct from old.snap_category
       or new.snap_condition is distinct from old.snap_condition
       or new.snap_p25 is distinct from old.snap_p25
       or new.snap_median is distinct from old.snap_median
       or new.snap_p75 is distinct from old.snap_p75
       or new.snap_comps_hash is distinct from old.snap_comps_hash
       or new.snap_badge_eligible is distinct from old.snap_badge_eligible
       or new.snap_live_verified is distinct from old.snap_live_verified then
      raise exception 'listing_snapshot_immutable';
    end if;
  end if;

  if new.snap_badge_eligible
     and new.created_at > now() - interval '30 days'
     and new.snap_median > 0 then
    if new.asking_price <= (new.snap_median * 0.85) then
      new.fair_price_badge := 'great_deal';
    elsif new.asking_price <= (new.snap_median * 1.10) then
      new.fair_price_badge := 'fair';
    else
      new.fair_price_badge := 'none';
    end if;
  else
    new.fair_price_badge := 'none';
  end if;
  return new;
end $$;

create trigger trg_listing_snapshot_badge
  before insert or update on public.listings
  for each row execute function public.enforce_listing_snapshot_and_badge();

-- 8. Favorites, Weighted Reports, Blocks & Phone Reveal Log
create table public.favorites (
  user_id uuid references auth.users(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create table public.listing_reports (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reporter_device_key text not null,
  category text not null check (category in ('scam','prohibited','counterfeit','offensive','wrong_price','spam','other')),
  weight numeric(4,2) not null,
  ip_bucket text,
  note text check (char_length(note) <= 500),
  status text not null default 'open' check (status in ('open','upheld','dismissed')),
  created_at timestamptz not null default now(),
  unique (listing_id, reporter_id),
  unique (listing_id, reporter_device_key)
);
create index listing_reports_open_idx on public.listing_reports (listing_id) where status = 'open';

create table public.blocks (
  blocker_id uuid references auth.users(id) on delete cascade,
  blocked_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table public.phone_reveal_log (
  id bigint generated always as identity primary key,
  viewer_id uuid references auth.users(id) on delete set null,
  listing_id uuid references public.listings(id) on delete set null,
  seller_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index phone_reveal_viewer_time_idx on public.phone_reveal_log (viewer_id, created_at desc);

-- 9. Minimal Text-Only In-App Chat (Supabase Realtime)
create table public.market_threads (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  seller_id uuid not null references auth.users(id) on delete cascade,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (listing_id, buyer_id),
  check (buyer_id <> seller_id)
);
create index market_threads_buyer_idx on public.market_threads (buyer_id, last_message_at desc);
create index market_threads_seller_idx on public.market_threads (seller_id, last_message_at desc);

create table public.market_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.market_threads(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 800),
  flagged_scam_pattern text,
  created_at timestamptz not null default now()
);
create index market_messages_thread_idx on public.market_messages (thread_id, created_at asc);
alter publication supabase_realtime add table public.market_messages;

-- 10. Core Security-Definer RPCs
create or replace function public.consume_attestation_nonce(p_nonce text)
returns boolean language sql security definer set search_path = public as $$
  update attestation_nonces set used_at = now()
   where nonce = p_nonce and used_at is null and expires_at > now()
   returning true;
$$;

create or replace function public.rl_hit(p_key text, p_window_s int, p_max int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  w bigint := floor(extract(epoch from now()) / p_window_s);
  cur int;
  prev int;
  frac numeric := (extract(epoch from now())::numeric % p_window_s) / p_window_s;
begin
  insert into rate_limits (key, bucket, count) values (p_key, w, 1)
    on conflict (key, bucket) do update set count = rate_limits.count + 1
    returning count into cur;
  select count into prev from rate_limits where key = p_key and bucket = w - 1;
  return cur + coalesce(prev, 0) * (1 - frac) <= p_max;
end $$;

create or replace function public.similar_photos(p_hash bigint, p_max int default 6)
returns table(id bigint, owner_id uuid, listing_id uuid, dist int)
language sql stable security definer set search_path = public as $$
  select * from (
    select id, owner_id, listing_id, bit_count((dhash # p_hash)::bit(64))::int as dist
      from photo_hashes
     where b0 = ((p_hash >> 48) & 65535)
        or b1 = ((p_hash >> 32) & 65535)
        or b2 = ((p_hash >> 16) & 65535)
        or b3 = (p_hash & 65535)
  ) c
  where dist <= p_max;
$$;

create or replace function public.get_seller_card(p_seller uuid)
returns table(display_name text, city text, member_since timestamptz, has_whatsapp boolean)
language sql stable security definer set search_path = public as $$
  select display_name, city, created_at as member_since, (whatsapp_e164 is not null) as has_whatsapp
    from profiles where id = p_seller;
$$;

create or replace function public.reveal_seller_phone(p_listing uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_seller uuid; v_phone text; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'auth_required'; end if;
  select user_id into v_seller from listings
   where id = p_listing and status = 'active' and moderation_status = 'approved';
  if v_seller is null then raise exception 'listing_unavailable'; end if;
  if exists (select 1 from blocks b where (b.blocker_id = v_seller and b.blocked_id = v_uid)
                                       or (b.blocker_id = v_uid and b.blocked_id = v_seller))
    then raise exception 'blocked'; end if;
  if (select count(*) from phone_reveal_log where viewer_id = v_uid and created_at > now() - interval '24 hours') >= 20
    then raise exception 'rate_limited'; end if;
  insert into phone_reveal_log (viewer_id, listing_id, seller_id) values (v_uid, p_listing, v_seller);
  select whatsapp_e164 into v_phone from profiles where id = v_seller;
  return v_phone;
end $$;

create or replace function public.my_quota()
returns public.scan_quotas language sql stable security definer set search_path = public as $$
  select * from scan_quotas where user_id = auth.uid();
$$;

-- 11. Strict RLS Lockdown (NEVER open to anon; internal tables are service_role only)
do $$ declare t text; begin
  foreach t in array array[
    'profiles','device_quotas','user_devices','attestation_nonces','app_attest_keys',
    'scan_quotas','revenuecat_entitlements','rc_events_seen','pro_devices','ad_rewards',
    'referrals','rate_limits','service_tokens','item_cache','scans','photo_hashes',
    'listings','favorites','listing_reports','blocks','phone_reveal_log',
    'market_threads','market_messages'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array[
    'device_quotas','user_devices','attestation_nonces','app_attest_keys','scan_quotas',
    'revenuecat_entitlements','rc_events_seen','pro_devices','ad_rewards','referrals',
    'rate_limits','service_tokens','item_cache','photo_hashes','listing_reports','phone_reveal_log'
  ] loop
    execute format('revoke all on public.%I from authenticated', t);
  end loop;
end $$;

revoke all on function public.rl_hit, public.similar_photos, public.consume_attestation_nonce from public, anon, authenticated;
revoke all on function public.reveal_seller_phone(uuid), public.get_seller_card(uuid), public.my_quota() from public, anon;
grant execute on function public.reveal_seller_phone(uuid), public.get_seller_card(uuid), public.my_quota() to authenticated;

create policy profiles_self_select on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_self_update on public.profiles for update to authenticated using (id = auth.uid());
revoke update on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, whatsapp_e164, city, location, locale, currency) on public.profiles to authenticated;

create policy scans_self_select on public.scans for select to authenticated using (user_id = auth.uid());
create policy scans_self_update on public.scans for update to authenticated using (user_id = auth.uid());
create policy scans_self_delete on public.scans for delete to authenticated using (user_id = auth.uid());
revoke insert, update on public.scans from authenticated;
grant select, delete on public.scans to authenticated;
grant update (user_feedback, in_vault) on public.scans to authenticated;

create policy listings_auth_read on public.listings for select to authenticated using (
  user_id = auth.uid()
  or (status = 'active' and moderation_status = 'approved' and expires_at > now()
      and not exists (select 1 from public.blocks b
        where (b.blocker_id = auth.uid() and b.blocked_id = listings.user_id)
           or (b.blocker_id = listings.user_id and b.blocked_id = auth.uid())))
);
create policy listings_owner_update on public.listings for update to authenticated using (user_id = auth.uid());
revoke insert, update on public.listings from authenticated;
grant select on public.listings to authenticated;
grant update (title, description, asking_price, status, sold_price, sold_at, cross_posted_platforms) on public.listings to authenticated;

create policy favorites_own on public.favorites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, delete on public.favorites to authenticated;

create policy blocks_own on public.blocks for all to authenticated
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());
grant select, insert, delete on public.blocks to authenticated;

create policy threads_participant on public.market_threads for all to authenticated
  using (auth.uid() in (buyer_id, seller_id))
  with check (
    auth.uid() = buyer_id
    and not exists (select 1 from public.blocks b
      where (b.blocker_id = buyer_id and b.blocked_id = seller_id)
         or (b.blocker_id = seller_id and b.blocked_id = buyer_id))
  );
grant select, insert on public.market_threads to authenticated;

create policy messages_participant_select on public.market_messages for select to authenticated
  using (exists (select 1 from public.market_threads t where t.id = thread_id and auth.uid() in (t.buyer_id, t.seller_id)));
create policy messages_participant_insert on public.market_messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.market_threads t
       where t.id = thread_id and auth.uid() in (t.buyer_id, t.seller_id)
         and not exists (select 1 from public.blocks b
           where (b.blocker_id = t.buyer_id and b.blocked_id = t.seller_id)
              or (b.blocker_id = t.seller_id and b.blocked_id = t.buyer_id))
    )
  );
grant select, insert on public.market_messages to authenticated;

-- 12. pg_cron Scheduled Maintenance Jobs
select cron.schedule('rl-gc', '17 3 * * *',
  $$delete from public.rate_limits where bucket < floor(extract(epoch from now())/60) - 2880$$);
select cron.schedule('nonce-gc', '*/15 * * * *',
  $$delete from public.attestation_nonces where expires_at < now() - interval '1 hour'$$);
select cron.schedule('quota-reset', '5 0 1 * *',
  $$update public.scan_quotas set month = date_trunc('month', now())::date,
    monthly_free_used = 0, ad_views_month = 0, ad_scans_month = 0, pro_used_month = 0$$);
select cron.schedule('listing-expire', '0 * * * *',
  $$update public.listings set status = 'expired' where status = 'active' and expires_at < now()$$);
select cron.schedule('listing-auto-restore', '30 * * * *',
  $$update public.listings l set moderation_status = 'approved', hidden_at = null, auto_restore_at = null
     where l.moderation_status = 'hidden_auto' and l.auto_restore_at <= now()
       and coalesce((select sum(weight) from public.listing_reports r
                      where r.listing_id = l.id and r.status = 'open'), 0) < 3.0$$);
