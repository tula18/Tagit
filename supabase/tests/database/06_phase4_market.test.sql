-- Phase 4 Market: profile trigger, atomic publish (caps, snapshot, photo hash), weighted reports
-- (attested weights, competitor 0.3×, referral/device/block zeroing, corroborated auto-hide),
-- 72h auto-restore, cross-account dHash band match, feed radius + Israel-wide fallback, renew,
-- owner sold transition, broker score, chat RLS (non-participants & blocked users) + scam tagging.
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);

-- Isolate from `pnpm seed:market` data (rolled back with the transaction).
update public.listings set status = 'removed' where user_id in (select id from auth.users where email like '%@seed.tagit.local');

-- Users (created_at drives account age). c1/c2 sellers, r* reporters, b1 buyer, x1 stranger.
insert into auth.users (id, email, aud, role, is_anonymous, created_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'seller1@test.local', 'authenticated', 'authenticated', false, now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'seller2@test.local', 'authenticated', 'authenticated', false, now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000d1', 'veteran1@test.local', 'authenticated', 'authenticated', false, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000d2', 'veteran2@test.local', 'authenticated', 'authenticated', false, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000d3', 'competitor@test.local', 'authenticated', 'authenticated', false, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000d4', 'newbie@test.local', 'authenticated', 'authenticated', false, now() - interval '3 hours'),
  ('00000000-0000-0000-0000-0000000000d5', 'friend@test.local', 'authenticated', 'authenticated', false, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000d6', 'midage@test.local', 'authenticated', 'authenticated', false, now() - interval '5 days'),
  ('00000000-0000-0000-0000-0000000000e1', 'buyer@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e2', 'stranger@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days');
insert into public.device_quotas (device_key, platform, trust) values
  ('dk-v1', 'ios', 'attested'), ('dk-v2', 'android', 'attested'), ('dk-comp', 'ios', 'attested'),
  ('dk-new', 'ios', 'attested'), ('dk-friend', 'ios', 'attested'), ('dk-mid', 'android', 'attested'),
  ('dk-unv', 'android', 'unverified'), ('dk-seller1', 'ios', 'attested');
insert into public.user_devices (user_id, device_key) values ('00000000-0000-0000-0000-0000000000c1', 'dk-seller1');
insert into public.referrals (referrer_id, referee_id, referee_device_key) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000d5', 'dk-friend');

select is((select count(*)::int from public.profiles where id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2')), 2,
  'auth user insert creates a profile row');

-- Helper: a completed scan + approved listing (via create_listing) for a user.
create function pg_temp.mk(p_id uuid, p_user uuid, p_cat text, p_lat float8, p_lng float8, p_hash bigint, p_price numeric default 900, p_city text default 'Tel Aviv')
returns uuid language plpgsql as $$
declare v_scan uuid := gen_random_uuid();
begin
  insert into public.scans (id, user_id, status, photo_paths, currency, region, stage_a_json, valuation_json, comps_json, front_dhash)
  values (v_scan, p_user, 'complete', array['x/front.webp'], 'ILS', 'IL',
          jsonb_build_object('brand', 'Sony', 'model', 'WH-1000XM5', 'category', p_cat, 'canonical_key', 'sony|wh-1000xm5', 'is_screen_or_stock_photo', false),
          jsonb_build_object('quickSale', 800, 'fairPrice', 1000, 'topDollar', 1150, 'effectiveCondition', 'good',
                             'badge', jsonb_build_object('eligible', true, 'failed', '[]'::jsonb)),
          '[]'::jsonb, p_hash);
  perform public.create_listing(p_id, p_user, v_scan, 'Sony WH-1000XM5', 'Great headphones, barely used', p_price, 'ILS',
    p_city, p_lat, p_lng, array[p_id::text || '/0.webp'], 'approved', 0::smallint, 25, 10, 10);
  return v_scan;
end $$;

-- Reporters with a completed scan (weight 1.0 needs >= 1 scan).
insert into public.scans (user_id, status, photo_paths, currency, region)
select u, 'complete', array['x'], 'ILS', 'IL' from unnest(array[
  '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d3',
  '00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d5']::uuid[]) u;

-- ── Publish ──────────────────────────────────────────────────────────────────────────────────
select lives_ok($$select pg_temp.mk('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'audio', 32.0853, 34.7818, 1234567890123)$$,
  'create_listing publishes a snapshot listing');
select results_eq($$select fair_price_badge::text, snap_live_verified, snap_median::numeric, moderation_status::text
                     from public.listings where id = '10000000-0000-0000-0000-000000000001'$$,
  $$values ('fair'::text, true, 1000::numeric, 'approved'::text)$$, 'badge from the immutable snapshot: 900 ≤ 1.10×1000 → fair');
select is((select count(*)::int from public.photo_hashes where listing_id = '10000000-0000-0000-0000-000000000001'), 1, 'photo hash recorded for the listing');
select throws_ok($$select public.create_listing(gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1',
    (select scan_id from public.listings where id = '10000000-0000-0000-0000-000000000001'), 'Again', '', 500, 'ILS', 'Tel Aviv', 32, 34.8,
    array['a.webp'], 'approved', 0::smallint, 1, 10, 10)$$, 'P0001', 'cap_active', 'active-listing cap enforced');
select throws_ok($$select public.create_listing(gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1',
    (select scan_id from public.listings where id = '10000000-0000-0000-0000-000000000001'), 'Again', '', 500, 'ILS', 'Tel Aviv', 32, 34.8,
    array['a.webp'], 'approved', 0::smallint, 25, 1, 10)$$, 'P0001', 'cap_daily', 'daily publish cap enforced');
select throws_ok($$select public.create_listing(gen_random_uuid(), '00000000-0000-0000-0000-0000000000d4',
    (select id from public.scans where user_id = '00000000-0000-0000-0000-0000000000d4' limit 1), 'New', '', 500, 'ILS', 'Tel Aviv', 32, 34.8,
    array['a.webp'], 'approved', 0::smallint, 25, 10, 0)$$, 'P0001', 'cap_first_week', 'first-7-days cap enforced');
select throws_ok($$update public.listings set snap_median = 1 where id = '10000000-0000-0000-0000-000000000001'$$,
  'P0001', 'listing_snapshot_immutable', 'snapshot stays immutable');

-- Publish gate inputs
select results_eq($$select (g->>'pro')::boolean, (g->>'max_active')::int, (g->>'active')::int, (g->>'completed_scans')::int, g->>'device_trust'
                     from public.listing_publish_gate('00000000-0000-0000-0000-0000000000c1', 'dk-seller1') g$$,
  $$values (false, 5, 1, 1, 'attested'::text)$$, 'publish gate: free caps, counts, trust');

-- ── Weighted reports ─────────────────────────────────────────────────────────────────────────
-- A competitor: active audio listing 2 km away.
select pg_temp.mk('10000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000d3', 'audio', 32.1, 34.79, x'0F1E2D3C4B5A6978'::bigint);
select pg_temp.mk('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'audio', 32.0855, 34.782, x'7A3C5E1F2B4D6E8F'::bigint);

select results_eq($$select weight, hidden from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d1', 'dk-v1', 'scam', 'ip-a', null)$$, $$values (1.00::numeric, false)$$,
  'veteran attested reporter with a scan → 1.0');
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d3', 'dk-comp', 'scam', 'ip-b', null)$$, $$values (0.30::numeric)$$,
  'same-category seller within 10 km → competitor 0.3× dampening');
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d4', 'dk-new', 'scam', 'ip-c', null)$$, $$values (0.10::numeric)$$,
  'account < 48h → 0.1');
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d6', 'dk-mid', 'spam', 'ip-d', null)$$, $$values (0.50::numeric)$$,
  '2–13 day attested account → 0.5');
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d5', 'dk-friend', 'scam', 'ip-e', null)$$, $$values (0.00::numeric)$$,
  'reporter in the seller''s referral graph → 0');
select throws_ok($$select * from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d1', 'dk-v1', 'spam', 'ip-a', null)$$, 'P0001', 'already_reported', 'one report per reporter');
select throws_ok($$select * from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000c1', 'dk-seller1', 'spam', 'ip-a', null)$$, 'P0001', 'cannot_report_own', 'no self-reports');
select is((select moderation_status::text from public.listings where id = '10000000-0000-0000-0000-000000000002'), 'approved',
  'Σw 1.4 < 2.0 → still visible');
select results_eq($$select weight, hidden from public.submit_listing_report('10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-0000000000d2', 'dk-v2', 'prohibited', 'ip-b', null)$$, $$values (1.00::numeric, true)$$,
  'Σw ≥ 2.0 across ≥2 devices and ≥2 IP buckets → auto-hide');
select results_eq($$select moderation_status::text, auto_restore_at between now() + interval '71 hours' and now() + interval '73 hours'
                     from public.listings where id = '10000000-0000-0000-0000-000000000002'$$,
  $$values ('hidden_auto'::text, true)$$, 'hidden_auto with auto_restore_at = now() + 72h');

-- Same IP bucket for every report → never auto-hidden, however heavy.
select pg_temp.mk('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'audio', 32.0853, 34.7818, x'55AA33CC0FF0E11E'::bigint);
select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d1', 'dk-v1', 'scam', 'ip-same', null);
select is((select hidden from public.submit_listing_report('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d2', 'dk-v2', 'scam', 'ip-same', null)),
  false, 'Σw 2.0 from one IP bucket → no auto-hide');
-- Non-scam categories never auto-hide.
select pg_temp.mk('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c1', 'audio', 32.0853, 34.7818, x'3C3C3C3CA5A5A5A5'::bigint);
select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d1', 'dk-v1', 'spam', 'ip-1', null);
select is((select hidden from public.submit_listing_report('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d2', 'dk-v2', 'offensive', 'ip-2', null)),
  false, 'spam/offensive reports queue for review only');
-- Seller blocked the reporter → 0.
insert into public.blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2');
insert into public.scans (user_id, status, photo_paths, currency, region) values ('00000000-0000-0000-0000-0000000000e2', 'complete', array['x'], 'ILS', 'IL');
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-0000000000e2', 'dk-unv', 'scam', 'ip-x', null)$$, $$values (0.00::numeric)$$, 'reporter blocked by seller → 0');
delete from public.blocks where blocker_id = '00000000-0000-0000-0000-0000000000c1';
-- Reporter using one of the seller's devices → 0.
select results_eq($$select weight from public.submit_listing_report('10000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-0000000000d6', 'dk-seller1', 'scam', 'ip-z', null)$$, $$values (0.00::numeric)$$, 'reporter on the seller''s device → 0');

-- ── 72h auto-restore ─────────────────────────────────────────────────────────────────────────
select is(public.auto_restore_listings(), 0, 'nothing restored before 72h');
update public.listings set auto_restore_at = now() - interval '1 minute' where id = '10000000-0000-0000-0000-000000000002';
select pg_temp.mk('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c1', 'audio', 32.0853, 34.7818, x'6969969600FF00FF'::bigint);
update public.listings set moderation_status = 'hidden_auto', hidden_at = now() - interval '73 hours', auto_restore_at = now() - interval '1 hour'
 where id = '10000000-0000-0000-0000-000000000005';
insert into public.listing_reports (listing_id, reporter_id, reporter_device_key, category, weight, ip_bucket) values
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'dk-v1', 'scam', 1.0, 'i1'),
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d2', 'dk-v2', 'scam', 1.0, 'i2'),
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d3', 'dk-comp', 'scam', 1.0, 'i3');
select is(public.auto_restore_listings(), 1, 'one listing due for restore');
select is((select moderation_status::text from public.listings where id = '10000000-0000-0000-0000-000000000002'), 'approved',
  'after 72h with open Σw 2.3 < 3.0 → restored');
select is((select moderation_status::text from public.listings where id = '10000000-0000-0000-0000-000000000005'), 'hidden_auto',
  'open Σw ≥ 3.0 → stays hidden for human review');
update public.listing_reports set status = 'dismissed' where listing_id = '10000000-0000-0000-0000-000000000005' and reporter_id = '00000000-0000-0000-0000-0000000000d3';
select is(public.auto_restore_listings(), 1, 'dismissing a report brings it under 3.0 → restored');

-- ── Cross-account dHash band match ──────────────────────────────────────────────────────────
-- seller2's photo differs from seller1's listing #1 by 3 bits in three different 16-bit bands.
select ok(exists (select 1 from public.similar_photos(1234567890123 # ((1::bigint << 50) | (1::bigint << 20) | 1), 6) s
                   where s.owner_id = '00000000-0000-0000-0000-0000000000c1' and s.dist = 3),
  'near-duplicate (3 bits) found across accounts via band index');
select ok(not exists (select 1 from public.similar_photos(1234567890123 # x'0F0F0F0F0F0F0F0F'::bigint, 6) s
                       where s.listing_id = '10000000-0000-0000-0000-000000000001'),
  'unrelated photo (32 bits apart) not matched');
select is((select count(distinct owner_id)::int from public.similar_photos(x'7A3C5E1F2B4D6E8E'::bigint, 6)), 1, 'distinct-seller count for the stolen-photo rule');

-- ── Feed: radius + Israel-wide fallback + blocks ────────────────────────────────────────────
select pg_temp.mk('10000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c2', 'audio', 32.794, 34.9896, x'1248124812481248'::bigint, 700, 'Haifa');
select is((select count(*)::int from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 5, null, null, 60, 0) where not fallback),
  6, 'Tel Aviv 5 km: all six local listings (zero-weight reports never corroborate a hide)');
select results_eq($$select fallback, round(distance_km)::int from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 5, null, null, 60, 0)
                     where id = '10000000-0000-0000-0000-000000000006'$$,
  $$values (true, 81)$$, '< 10 local → Haifa appended as "More across Israel"');
select is((select fallback from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 5, null, null, 60, 0) limit 1), false,
  'local rows come before fallback rows');
select is((select count(*)::int from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 25, 'gaming', null, 60, 0)), 0,
  'category filter');
select is((select count(*)::int from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 25, null, 'sony', 60, 0)), 7,
  'text search matches titles');
insert into public.blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e1');
select is((select count(*)::int from public.market_feed('00000000-0000-0000-0000-0000000000e1', 32.0853, 34.7818, 5, null, null, 60, 0)
            where id = '10000000-0000-0000-0000-000000000006'), 0, 'listings of a seller who blocked the viewer are hidden');

-- ── Renew + sold ────────────────────────────────────────────────────────────────────────────
update public.listings set status = 'expired', expires_at = now() - interval '1 day' where id = '10000000-0000-0000-0000-000000000003';
select ok(public.renew_listing('00000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-000000000003', 25) > now() + interval '29 days', 'renew → +30 days');
select is((select status::text from public.listings where id = '10000000-0000-0000-0000-000000000003'), 'active', 'expired listing re-activated');
select throws_ok($$select public.renew_listing('00000000-0000-0000-0000-0000000000c2', '10000000-0000-0000-0000-000000000003', 25)$$,
  'P0001', 'listing_not_found', 'only the owner can renew');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
select lives_ok($$update public.listings set status = 'sold', sold_price = 850 where id = '10000000-0000-0000-0000-000000000004'$$, 'owner marks as sold');
select throws_ok($$update public.listings set status = 'active' where id = '10000000-0000-0000-0000-000000000004'$$,
  'P0001', 'listing_status_transition_forbidden', 'sold listing cannot be re-activated by the owner');
reset role;
select ok((select sold_at is not null from public.listings where id = '10000000-0000-0000-0000-000000000004'), 'sold_at stamped');
select is(jsonb_array_length(public.tagit_sold_comps('sony|wh-1000xm5', 'ILS')), 1, 'sold listing feeds tagit_sold comps');

-- ── Broker score ────────────────────────────────────────────────────────────────────────────
select is(public.broker_score('00000000-0000-0000-0000-0000000000c2', 'audio', 'x', false, true, 0.7), 15::smallint, 'contact cues → +15');

-- ── Chat RLS ────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
select lives_ok($$insert into public.market_threads (id, listing_id, buyer_id, seller_id) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1')$$,
  'buyer opens a thread');
select throws_ok($$insert into public.market_threads (listing_id, buyer_id, seller_id) values
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c2')$$,
  'P0001', 'seller_mismatch', 'seller_id must be the listing owner');
select lives_ok($$insert into public.market_messages (thread_id, sender_id, body) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'העברתי לך בביט, תבדוק')$$, 'participant sends a message');
select is((select flagged_scam_pattern from public.market_messages where thread_id = '20000000-0000-0000-0000-000000000001'), 'payment',
  'Bit/PayBox wording tagged server-side');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
select is_empty($$select * from public.market_messages$$, 'non-participant cannot read the thread');
select throws_ok($$insert into public.market_messages (thread_id, sender_id, body) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'hi')$$, '42501', null, 'non-participant cannot post');

-- Seller blocks the buyer → buyer can no longer post.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
insert into public.blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
select throws_ok($$insert into public.market_messages (thread_id, sender_id, body) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'still there?')$$, '42501', null, 'blocked user cannot post');
select is_empty($$select 1 from public.listings where user_id = '00000000-0000-0000-0000-0000000000c1' and status = 'active'$$,
  'RLS: buyer blocked by the seller no longer sees the seller''s listings');
reset role;

select * from finish();
rollback;
