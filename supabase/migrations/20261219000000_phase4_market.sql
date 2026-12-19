-- Phase 4 — Tagit Market, text-only chat, moderation & anti-cheat (spec §9.3, §10).
-- Tables/RLS/cron come from the v1 schema; this adds the server logic around them.

-- 1. Every auth user gets a profile row (display name, WhatsApp, city live there).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

-- 2. Owner-side listing edits: only the transitions a seller may make (sold / removed), and a sold
--    listing stamps sold_at. Service role (Edge Functions, cron) is not restricted.
create or replace function public.guard_listing_owner_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return new; end if;
  if new.status is distinct from old.status then
    if not (old.status in ('active', 'expired') and new.status in ('sold', 'removed')) then
      raise exception 'listing_status_transition_forbidden';
    end if;
  end if;
  if new.status = 'sold' then
    if new.sold_price is null or new.sold_price <= 0 then raise exception 'sold_price_required'; end if;
    new.sold_at := coalesce(new.sold_at, now());
  elsif new.sold_price is distinct from old.sold_price or new.sold_at is distinct from old.sold_at then
    raise exception 'sold_fields_require_sold_status';
  end if;
  if old.status in ('sold', 'removed') and (new.asking_price, new.title, new.description) is distinct from (old.asking_price, old.title, old.description) then
    raise exception 'listing_closed';
  end if;
  return new;
end $$;
create trigger trg_listing_owner_update before update on public.listings
  for each row execute function public.guard_listing_owner_update();

-- 3. Chat integrity. RLS lets the buyer insert a thread; the trigger makes sure seller_id really is
--    the listing owner and the listing is live (RLS alone can't see the listing row).
create or replace function public.enforce_thread_integrity()
returns trigger language plpgsql security definer set search_path = public as $$
declare v listings%rowtype;
begin
  select * into v from listings where id = new.listing_id;
  if not found or v.status <> 'active' or v.moderation_status <> 'approved' or v.expires_at <= now() then
    raise exception 'listing_unavailable';
  end if;
  if new.seller_id <> v.user_id then raise exception 'seller_mismatch'; end if;
  return new;
end $$;
create trigger trg_thread_integrity before insert on public.market_threads
  for each row execute function public.enforce_thread_integrity();

-- Messages: per-sender rate limit (20/min), server-side scam-pattern tag, thread recency bump.
create or replace function public.chat_message_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not rl_hit('chat:u:' || new.sender_id::text, 60, 20) then raise exception 'rate_limited'; end if;
  new.flagged_scam_pattern := case
    when new.body ~* '(העברתי|אישור העברה|ביט|פייבוקס|paybox|transfer|(^|[^a-z])bit([^a-z]|$))' then 'payment'
    when new.body ~* '(https?://|www\.|t\.me/)' then 'link'
    when new.body ~* '(עודף|שלחתי יותר|העברתי יותר|אשלם יותר|אעביר יותר|את ההפרש|overpa|send (me )?(back )?the (change|difference))' then 'overpay'
    else null end;
  return new;
end $$;
create trigger trg_chat_message_before_insert before insert on public.market_messages
  for each row execute function public.chat_message_before_insert();

create or replace function public.chat_message_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update market_threads set last_message_at = new.created_at where id = new.thread_id;
  return null;
end $$;
create trigger trg_chat_message_after_insert after insert on public.market_messages
  for each row execute function public.chat_message_after_insert();

-- 4. Publish gate inputs (spec §9.3): plan, caps, account age, completed scans, device trust.
create or replace function public.listing_publish_gate(p_user uuid, p_device_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  with pro as (
    select exists (select 1 from revenuecat_entitlements e where e.user_id = p_user
                     and e.status in ('trial', 'active', 'grace') and (e.expires_at is null or e.expires_at > now())) as is_pro
  )
  select jsonb_build_object(
    'pro', (select is_pro from pro),
    'max_active', case when (select is_pro from pro) then 25 else 5 end,
    'max_daily', case when (select is_pro from pro) then 10 else 3 end,
    'max_first_week', case when (select is_pro from pro) then 10 else 3 end,
    'active', (select count(*) from listings where user_id = p_user and status = 'active'),
    'last_24h', (select count(*) from listings where user_id = p_user and created_at > now() - interval '24 hours'),
    'total', (select count(*) from listings where user_id = p_user),
    'account_age_hours', (select extract(epoch from now() - created_at) / 3600 from auth.users where id = p_user),
    'completed_scans', (select count(*) from scans where user_id = p_user and status = 'complete'),
    'device_trust', (select trust from device_quotas where device_key = p_device_key)
  );
$$;

-- 5. Broker score (spec §9.3 — logged in v1.0, soft review at >= 60).
create or replace function public.broker_score(
  p_user uuid, p_category text, p_description text, p_stock_photo boolean, p_contact_cues boolean, p_price_ratio numeric
) returns smallint language plpgsql stable security definer set search_path = public, extensions as $$
declare
  score int := 0;
  ratios numeric[];
begin
  -- +25: >= 10 same-category new/sealed (like_new) listings in 30 days (incl. this one).
  if (select count(*) from listings where user_id = p_user and snap_category = p_category
        and snap_condition = 'like_new' and created_at > now() - interval '30 days') + 1 >= 10 then
    score := score + 25;
  end if;
  -- +20: duplicate description (trigram similarity > 0.8) across >= 3 listings (incl. this one).
  if char_length(coalesce(p_description, '')) >= 20 and (select count(*) from listings where user_id = p_user
        and similarity(description, p_description) > 0.8) + 1 >= 3 then
    score := score + 20;
  end if;
  -- +15: stock/screen-photo flags on >= 2 listings (incl. this one).
  if (select count(*) from listings l join scans s on s.id = l.scan_id where l.user_id = p_user
        and (s.stage_a_json->>'is_screen_or_stock_photo')::boolean) + (case when p_stock_photo then 1 else 0 end) >= 2 then
    score := score + 15;
  end if;
  -- +15: phone / URL / Telegram / wholesale / nationwide-shipping / stock wording.
  if p_contact_cues then score := score + 15; end if;
  -- +10: uniform "retail minus X%" pricing — >= 3 recent listings priced at the same discount
  --      (spread < 2 points) below the valuation median.
  select array_agg(r) into ratios from (
    select asking_price / nullif(snap_median, 0) as r from listings
     where user_id = p_user and created_at > now() - interval '30 days' and snap_median > 0
    union all select p_price_ratio
  ) x where r is not null;
  if coalesce(array_length(ratios, 1), 0) >= 3
     and (select max(v) - min(v) from unnest(ratios) v) < 0.02
     and (select avg(v) from unnest(ratios) v) < 0.95 then
    score := score + 10;
  end if;
  return least(score, 100);
end $$;

-- 6. Atomic listing create: caps re-checked under a per-user lock (no publish races), photo hash
--    recorded for cross-account stolen-photo checks.
create or replace function public.create_listing(
  p_id uuid, p_user uuid, p_scan uuid, p_title text, p_description text, p_price numeric, p_currency app_currency,
  p_city text, p_lat double precision, p_lng double precision, p_photo_paths text[],
  p_moderation moderation_status, p_broker smallint,
  p_max_active int, p_max_daily int, p_max_first_week int
) returns table(fair_price_badge price_badge) language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  s scans%rowtype;
  v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('publish:' || p_user::text));
  if (select count(*) from listings where user_id = p_user and status = 'active') >= p_max_active then raise exception 'cap_active'; end if;
  if (select count(*) from listings where user_id = p_user and created_at > now() - interval '24 hours') >= p_max_daily then raise exception 'cap_daily'; end if;
  if (select created_at from auth.users where id = p_user) > now() - interval '7 days'
     and (select count(*) from listings where user_id = p_user) >= p_max_first_week then raise exception 'cap_first_week'; end if;

  select * into s from scans where id = p_scan and user_id = p_user;
  if not found or s.status <> 'complete' then raise exception 'scan_not_ready'; end if;
  v := s.valuation_json;

  insert into listings (
    id, user_id, scan_id, snap_brand, snap_model, snap_category, snap_condition, snap_p25, snap_median, snap_p75,
    snap_comps_hash, snap_badge_eligible, snap_live_verified, title, description, asking_price, currency, city, location,
    photo_paths, moderation_status, broker_score
  ) values (
    p_id, p_user, p_scan, s.stage_a_json->>'brand', s.stage_a_json->>'model',
    coalesce(s.stage_a_json->>'category', 'general'), coalesce(v->>'effectiveCondition', 'good'),
    (v->>'quickSale')::numeric, (v->>'fairPrice')::numeric, (v->>'topDollar')::numeric,
    md5(coalesce(s.comps_json::text, '')),
    coalesce((v->'badge'->>'eligible')::boolean, false),
    not exists (select 1 from jsonb_array_elements_text(coalesce(v->'badge'->'failed', '[]'::jsonb)) f
                 where f in ('not_camera', 'capture_token', 'stale_capture', 'screen_or_stock_photo')),
    p_title, p_description, p_price, p_currency, p_city,
    st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_photo_paths, p_moderation, p_broker
  );

  if s.front_dhash is not null then
    insert into photo_hashes (owner_id, scan_id, listing_id, dhash) values (p_user, p_scan, p_id, s.front_dhash);
  end if;
  return query select l.fair_price_badge from listings l where l.id = p_id;
end $$;

-- 7. 1-tap renew (spec §10): 30 more days; an expired listing re-counts against the active cap.
create or replace function public.renew_listing(p_user uuid, p_listing uuid, p_max_active int)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare l listings%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('publish:' || p_user::text));
  select * into l from listings where id = p_listing and user_id = p_user for update;
  if not found then raise exception 'listing_not_found'; end if;
  if l.status not in ('active', 'expired') or l.moderation_status = 'rejected' then raise exception 'listing_not_renewable'; end if;
  if l.status = 'expired' and (select count(*) from listings where user_id = p_user and status = 'active') >= p_max_active then
    raise exception 'cap_active';
  end if;
  update listings set status = 'active', expires_at = now() + interval '30 days' where id = p_listing;
  return now() + interval '30 days';
end $$;

-- 8. Attested-device weighted reports (spec §9.3).
create or replace function public.submit_listing_report(
  p_listing uuid, p_reporter uuid, p_device_key text, p_category text, p_ip_bucket text, p_note text
) returns table(weight numeric, hidden boolean) language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  l listings%rowtype;
  v_age interval;
  v_attested boolean;
  v_scans int;
  w numeric;
  agg record;
  v_hidden boolean := false;
begin
  select * into l from listings where id = p_listing;
  if not found then raise exception 'listing_not_found'; end if;
  if l.user_id = p_reporter then raise exception 'cannot_report_own'; end if;

  select now() - created_at into v_age from auth.users where id = p_reporter;
  v_attested := coalesce((select trust = 'attested' from device_quotas where device_key = p_device_key), false);
  v_scans := (select count(*) from scans where user_id = p_reporter and status = 'complete');

  w := case
    when v_age >= interval '14 days' and v_attested and v_scans >= 1 then 1.0
    when v_age >= interval '48 hours' and v_attested then 0.5
    else 0.1 end;

  -- Competitor dampening: reporter sells the same category within 10 km.
  if exists (select 1 from listings c where c.user_id = p_reporter and c.status = 'active' and c.moderation_status = 'approved'
               and c.snap_category = l.snap_category and st_dwithin(c.location, l.location, 10000)) then
    w := w * 0.3;
  end if;
  -- Zero weight inside the seller's referral / device graph, or when the seller blocked the reporter.
  if exists (select 1 from referrals r where (r.referrer_id = p_reporter and r.referee_id = l.user_id)
                                          or (r.referrer_id = l.user_id and r.referee_id = p_reporter))
     or exists (select 1 from user_devices a join user_devices b on a.device_key = b.device_key
                 where a.user_id = p_reporter and b.user_id = l.user_id)
     or p_device_key in (select device_key from user_devices where user_id = l.user_id)
     or exists (select 1 from blocks b where b.blocker_id = l.user_id and b.blocked_id = p_reporter) then
    w := 0;
  end if;

  begin
    insert into listing_reports (listing_id, reporter_id, reporter_device_key, category, weight, ip_bucket, note)
    values (p_listing, p_reporter, p_device_key, p_category, round(w, 2), p_ip_bucket, nullif(p_note, ''));
  exception when unique_violation then
    raise exception 'already_reported';
  end;

  -- Auto-hide only for scam / prohibited with independent corroboration.
  if p_category in ('scam', 'prohibited') and l.moderation_status = 'approved' then
    select coalesce(sum(r.weight), 0) as sw, count(distinct r.reporter_device_key) as devices, count(distinct r.ip_bucket) as ips
      into agg from listing_reports r
     where r.listing_id = p_listing and r.status = 'open' and r.category in ('scam', 'prohibited') and r.weight > 0;
    if agg.sw >= 2.0 and agg.devices >= 2 and agg.ips >= 2 then
      update listings set moderation_status = 'hidden_auto', hidden_at = now(), auto_restore_at = now() + interval '72 hours'
       where id = p_listing;
      v_hidden := true;
    end if;
  end if;
  return query select round(w, 2), v_hidden;
end $$;

-- 72h auto-restore, as a function so it is testable; cron calls it.
create or replace function public.auto_restore_listings()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update listings l set moderation_status = 'approved', hidden_at = null, auto_restore_at = null
   where l.moderation_status = 'hidden_auto' and l.auto_restore_at <= now()
     and coalesce((select sum(weight) from listing_reports r where r.listing_id = l.id and r.status = 'open'), 0) < 3.0;
  get diagnostics n = row_count;
  return n;
end $$;
select cron.schedule('listing-auto-restore', '30 * * * *', $$select public.auto_restore_listings()$$);

-- 9. Market feed (spec §10): radius first (newest first); when fewer than 10 local listings match,
--    append Israel-wide ones by distance then recency (rendered under "More across Israel").
create or replace function public.market_feed(
  p_viewer uuid, p_lat double precision, p_lng double precision, p_radius_km int,
  p_category text, p_query text, p_limit int, p_offset int
) returns table(
  id uuid, user_id uuid, title text, asking_price numeric, currency app_currency, category text, city text,
  photo_path text, badge price_badge, live_verified boolean, created_at timestamptz, distance_km double precision, fallback boolean
) language sql stable security definer set search_path = public, extensions as $$
  with viewer as (select st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography as pt),
  q as (select nullif(trim(p_query), '') as q),
  base as (
    select l.*, st_distance(l.location, (select pt from viewer)) / 1000.0 as km
      from listings l
     where l.status = 'active' and l.moderation_status = 'approved' and l.expires_at > now()
       and (p_category is null or l.snap_category = any(string_to_array(p_category, ',')))
       and ((select q from q) is null
            or l.title ilike '%' || replace(replace(replace((select q from q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or similarity(l.title, (select q from q)) > 0.3)
       and not exists (select 1 from blocks b
                        where (b.blocker_id = p_viewer and b.blocked_id = l.user_id)
                           or (b.blocker_id = l.user_id and b.blocked_id = p_viewer))
  ),
  local as (select *, false as fb from base where km <= p_radius_km),
  wide as (select *, true as fb from base where km > p_radius_km and (select count(*) from local) < 10),
  merged as (select * from local union all select * from wide)
  select r.id, r.user_id, r.title, r.asking_price, r.currency, r.snap_category, r.city, r.photo_paths[1],
         r.fair_price_badge, r.snap_live_verified, r.created_at, r.km, r.fb
    from merged r
   order by r.fb, case when not r.fb then r.created_at end desc, r.km, r.created_at desc
   limit least(greatest(p_limit, 1), 60) offset greatest(p_offset, 0);
$$;

revoke all on function
  public.handle_new_user(), public.listing_publish_gate(uuid, text),
  public.broker_score(uuid, text, text, boolean, boolean, numeric),
  public.create_listing(uuid, uuid, uuid, text, text, numeric, app_currency, text, double precision, double precision, text[], moderation_status, smallint, int, int, int),
  public.renew_listing(uuid, uuid, int),
  public.submit_listing_report(uuid, uuid, text, text, text, text),
  public.auto_restore_listings(),
  public.market_feed(uuid, double precision, double precision, int, text, text, int, int),
  public.enforce_thread_integrity(), public.chat_message_before_insert(), public.chat_message_after_insert()
from public, anon, authenticated;
grant execute on function
  public.listing_publish_gate(uuid, text),
  public.broker_score(uuid, text, text, boolean, boolean, numeric),
  public.create_listing(uuid, uuid, uuid, text, text, numeric, app_currency, text, double precision, double precision, text[], moderation_status, smallint, int, int, int),
  public.renew_listing(uuid, uuid, int),
  public.submit_listing_report(uuid, uuid, text, text, text, text),
  public.auto_restore_listings(),
  public.market_feed(uuid, double precision, double precision, int, text, text, int, int),
  public.similar_photos(bigint, int)
to service_role;

-- Sellers read their own counterpart's public card in chat; buyers need the other side's name.
-- (get_seller_card is already granted to authenticated.)

-- Abuse strikes for cross-account stolen photos (>= 3 distinct sellers).
create or replace function public.add_abuse_strike(p_user uuid, p_device_key text)
returns void language sql security definer set search_path = public as $$
  update device_quotas set abuse_strikes = abuse_strikes + 1
   where device_key = p_device_key or device_key in (select device_key from user_devices where user_id = p_user);
$$;
revoke all on function public.add_abuse_strike(uuid, text) from public, anon, authenticated;
grant execute on function public.add_abuse_strike(uuid, text) to service_role;

-- 10. Block checks inside RLS must see BOTH directions. `blocks` is itself RLS-protected
--     (blocker sees own rows only), so the v1 policies' inline `exists (select … from blocks)`
--     silently missed blocks created by the *other* party. A definer helper fixes every policy.
create or replace function public.blocked_between(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocks b
                  where (b.blocker_id = p_a and b.blocked_id = p_b) or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function public.blocked_between(uuid, uuid) from public, anon;
grant execute on function public.blocked_between(uuid, uuid) to authenticated, service_role;

drop policy listings_auth_read on public.listings;
create policy listings_auth_read on public.listings for select to authenticated using (
  user_id = auth.uid()
  or (status = 'active' and moderation_status = 'approved' and expires_at > now()
      and not public.blocked_between(auth.uid(), listings.user_id))
);

drop policy threads_participant on public.market_threads;
create policy threads_participant on public.market_threads for all to authenticated
  using (auth.uid() in (buyer_id, seller_id))
  with check (auth.uid() = buyer_id and not public.blocked_between(buyer_id, seller_id));

drop policy messages_participant_insert on public.market_messages;
create policy messages_participant_insert on public.market_messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (select 1 from public.market_threads t
                 where t.id = thread_id and auth.uid() in (t.buyer_id, t.seller_id)
                   and not public.blocked_between(t.buyer_id, t.seller_id))
  );

-- 11. Expo push tokens (chat notifications via PushAdapter; console adapter in dev). The app
--     registers its token once expo-notifications is wired with credentials (Phase 6).
create table public.push_tokens (
  token text primary key check (char_length(token) between 10 and 200),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon;
create policy push_tokens_own on public.push_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_tokens to authenticated;

-- Thread lookup for chat-notify / UI: the counterpart + listing title (participants only).
create or replace function public.thread_for_notify(p_message bigint)
returns table(thread_id uuid, sender_id uuid, recipient_id uuid, listing_title text, body text, blocked boolean)
language sql stable security definer set search_path = public as $$
  select t.id, m.sender_id, case when m.sender_id = t.buyer_id then t.seller_id else t.buyer_id end,
         l.title, m.body, public.blocked_between(t.buyer_id, t.seller_id)
    from market_messages m join market_threads t on t.id = m.thread_id join listings l on l.id = t.listing_id
   where m.id = p_message;
$$;
revoke all on function public.thread_for_notify(bigint) from public, anon, authenticated;
grant execute on function public.thread_for_notify(bigint) to service_role;
