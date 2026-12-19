-- Phase 5 RPCs: RevenueCat event idempotency + ordering + pack credit, 2-device Pro cap, AdMob SSV
-- reward rules (IL 2 views / US 1 view, 2/month cap, transaction_id idempotency, one-time session),
-- referral abuse gates and reward-on-first-real-scan, and account-deletion cleanup.
begin;
create extension if not exists pgtap with schema extensions;
select plan(60);

insert into auth.users (id, email, aud, role, is_anonymous, created_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'payer@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e2', 'ads-il@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e3', 'ads-us@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e4', 'referrer@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e5', 'friend@test.local', 'authenticated', 'authenticated', false, now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000e6', null, 'authenticated', 'authenticated', true, now()),
  ('00000000-0000-0000-0000-0000000000e7', 'old@test.local', 'authenticated', 'authenticated', false, now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000e8', 'friend2@test.local', 'authenticated', 'authenticated', false, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000e9', 'leaver@test.local', 'authenticated', 'authenticated', false, now() - interval '30 days');
insert into public.device_quotas (device_key, platform, trust) values
  ('dk-p1', 'ios', 'attested'), ('dk-p2', 'android', 'attested'), ('dk-p3', 'ios', 'attested'),
  ('dk-ref', 'ios', 'attested'), ('dk-friend', 'android', 'attested'), ('dk-weak', 'android', 'unverified'), ('dk-friend2', 'ios', 'attested');
insert into public.user_devices (user_id, device_key) values ('00000000-0000-0000-0000-0000000000e4', 'dk-ref');

-- ── RevenueCat events ─────────────────────────────────────────────────────────────────────────
select is(public.rc_apply_event('ev-1', 'INITIAL_PURCHASE', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'TRIAL', 'APP_STORE', now() + interval '7 days', 1000, false),
  'applied', 'trial purchase applied');
select results_eq($$select status, period_type from public.revenuecat_entitlements where user_id = '00000000-0000-0000-0000-0000000000e1'$$,
  $$values ('trial'::text, 'trial'::text)$$, 'trial entitlement stored');
select is(public.rc_apply_event('ev-1', 'INITIAL_PURCHASE', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'TRIAL', 'APP_STORE', now() + interval '7 days', 1000, false),
  'duplicate', 'replayed event id → duplicate (rc_events_seen)');
select is(public.rc_apply_event('ev-3', 'RENEWAL', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'NORMAL', 'APP_STORE', now() + interval '1 year', 3000, false),
  'applied', 'renewal applied');
select is(public.rc_apply_event('ev-2', 'EXPIRATION', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'TRIAL', 'APP_STORE', now() - interval '1 minute', 2000, false),
  'stale', 'older event arriving late never overwrites newer state');
select is((select status from public.revenuecat_entitlements where user_id = '00000000-0000-0000-0000-0000000000e1'), 'active', 'still active after the stale expiration');
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000e1', null, false, false)$$,
  $$values ('pro'::text, 'full'::text)$$, 'active Pro → pro full scan');
select is(public.rc_apply_event('ev-4', 'CANCELLATION', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'NORMAL', 'APP_STORE', now() + interval '1 year', 4000, false),
  'applied', 'cancellation applied');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000e1', null, false, false)$$,
  $$values ('pro'::text)$$, 'cancelled keeps Pro until expires_at');
select is(public.rc_apply_event('ev-5', 'EXPIRATION', '00000000-0000-0000-0000-0000000000e1', 'pro', 'tagit_pro_annual', 'NORMAL', 'APP_STORE', now() - interval '1 second', 5000, false),
  'applied', 'expiration applied');
select is_empty($$select * from public.scan_quota_pick('00000000-0000-0000-0000-0000000000e1', null, false, false)$$, 'expired → no Pro scans');
select is(public.rc_apply_event('ev-6', 'NON_RENEWING_PURCHASE', '00000000-0000-0000-0000-0000000000e1', null, 'tagit_scan_pack_5', null, 'APP_STORE', null, 6000, true),
  'pack_credited', '5-scan pack credited');
select is(public.rc_apply_event('ev-6', 'NON_RENEWING_PURCHASE', '00000000-0000-0000-0000-0000000000e1', null, 'tagit_scan_pack_5', null, 'APP_STORE', null, 6000, true),
  'duplicate', 'pack webhook retry never double-credits');
select is((select pack_balance::int from public.scan_quotas where user_id = '00000000-0000-0000-0000-0000000000e1'), 5, 'pack_balance += 5 exactly once');
select is(public.rc_apply_event('ev-7', 'INITIAL_PURCHASE', 'not-a-uuid', 'pro', 'x', 'NORMAL', 'APP_STORE', null, 1, false), 'unknown_user', 'non-uuid app_user_id rejected');
select is(public.rc_apply_event('ev-8', 'INITIAL_PURCHASE', '00000000-0000-0000-0000-00000000ffff', 'pro', 'x', 'NORMAL', 'APP_STORE', null, 1, false), 'unknown_user', 'unknown user rejected');
select is(public.rc_apply_event('ev-9', 'TEST', '00000000-0000-0000-0000-0000000000e1', 'pro', 'x', 'NORMAL', 'APP_STORE', null, 9000, false), 'ignored', 'TEST events ignored');

-- Cancelled trial stays a trial (30-scan cap) until it expires.
select is(public.rc_apply_event('ev-10', 'INITIAL_PURCHASE', '00000000-0000-0000-0000-0000000000e9', 'pro', 'tagit_pro_annual', 'TRIAL', 'PLAY_STORE', now() + interval '5 days', 100, false), 'applied', 'second user trial');
select is(public.rc_apply_event('ev-11', 'CANCELLATION', '00000000-0000-0000-0000-0000000000e9', 'pro', 'tagit_pro_annual', 'TRIAL', 'PLAY_STORE', now() + interval '5 days', 200, false), 'applied', 'trial cancelled');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000e9', null, false, false)$$,
  $$values ('trial'::text)$$, 'cancelled trial still counts as trial');

-- ── Two-device Pro cap ────────────────────────────────────────────────────────────────────────
select results_eq($$select status from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p1')$$, $$values ('ok'::text)$$, 'device 1 ok');
select results_eq($$select status from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p2')$$, $$values ('ok'::text)$$, 'device 2 ok');
select results_eq($$select status from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p1')$$, $$values ('ok'::text)$$, 'known device stays ok');
select results_eq($$select status, jsonb_array_length(devices) from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p3')$$,
  $$values ('limit'::text, 2)$$, '3rd device → limit with the 2 active devices');
select is(public.pro_device_replace('00000000-0000-0000-0000-0000000000e1', 'dk-p3', 'nope'), 'not_found', 'unknown old device id');
select is(public.pro_device_replace('00000000-0000-0000-0000-0000000000e1', 'dk-p3', left('dk-p1', 12)), 'ok', 'replace device 1 with device 3');
select results_eq($$select status from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p3')$$, $$values ('ok'::text)$$, 'device 3 now ok');
select results_eq($$select status from public.pro_device_touch('00000000-0000-0000-0000-0000000000e1', 'dk-p1')$$, $$values ('limit'::text)$$, 'replaced device is out');
select is(public.pro_device_replace('00000000-0000-0000-0000-0000000000e1', 'dk-p1', left('dk-p2', 12)), 'swap_limit', 'max 1 swap per 30 days');

-- ── AdMob SSV rewards ─────────────────────────────────────────────────────────────────────────
insert into public.scan_quotas (user_id, market_region) values ('00000000-0000-0000-0000-0000000000e2', 'IL'), ('00000000-0000-0000-0000-0000000000e3', 'US');
create temp table s (k text primary key, v text) on commit drop;
insert into s select 'a' || n, (public.ad_session_issue('00000000-0000-0000-0000-0000000000e2', 'dk-p1')).ad_session from generate_series(1, 5) n;
insert into s select 'u' || n, (public.ad_session_issue('00000000-0000-0000-0000-0000000000e3', 'dk-p2')).ad_session from generate_series(1, 3) n;
select is((select (expires_at - now()) between interval '29 minutes' and interval '31 minutes' from public.attestation_nonces where nonce = (select v from s where k = 'a1')),
  true, 'ad_session nonce has a 30-minute TTL');
select results_eq($$select status, ad_views, ad_scans from public.ad_reward_apply('tx-1', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a1'), now())$$,
  $$values ('counted'::text, 1, 0)$$, 'IL: first view counted, no scan yet');
select results_eq($$select status from public.ad_reward_apply('tx-1', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a2'), now())$$,
  $$values ('duplicate'::text)$$, 'duplicate transaction_id is idempotent');
select results_eq($$select status, ad_views, ad_scans from public.ad_reward_apply('tx-2', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a2'), now())$$,
  $$values ('granted'::text, 2, 1)$$, 'IL: 2 views = 1 lite scan');
select results_eq($$select status from public.ad_reward_apply('tx-3', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a2'), now())$$,
  $$values ('bad_session'::text)$$, 'ad_session is one-time');
select results_eq($$select status from public.ad_reward_apply('tx-4', '00000000-0000-0000-0000-0000000000e3', (select v from s where k = 'a3'), now())$$,
  $$values ('bad_session'::text)$$, 'another user''s ad_session is rejected');
select results_eq($$select status from public.ad_reward_apply('tx-5', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a3'), now())$$, $$values ('counted'::text)$$, 'IL view 3');
select results_eq($$select status, ad_scans from public.ad_reward_apply('tx-6', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a4'), now())$$, $$values ('granted'::text, 2)$$, 'IL view 4 → 2nd scan');
select results_eq($$select status from public.ad_reward_apply('tx-7', '00000000-0000-0000-0000-0000000000e2', (select v from s where k = 'a5'), now())$$, $$values ('capped'::text)$$, 'monthly cap of 2 ad-scans');
select is((select ad_lite_balance::int from public.scan_quotas where user_id = '00000000-0000-0000-0000-0000000000e2'), 2, 'IL user earned exactly 2 lite scans');
select results_eq($$select status, ad_scans from public.ad_reward_apply('tx-8', '00000000-0000-0000-0000-0000000000e3', (select v from s where k = 'u1'), now())$$, $$values ('granted'::text, 1)$$, 'US: 1 view = 1 lite scan');
select is((select count(*)::int from public.ad_rewards where transaction_id in ('tx-1','tx-2','tx-5','tx-6','tx-7','tx-8')), 6, 'each transaction recorded once');

-- ── Referrals ─────────────────────────────────────────────────────────────────────────────────
create temp table rc on commit drop as select referral_code as code from public.profiles where id = '00000000-0000-0000-0000-0000000000e4';
select results_eq($$select status, reason from public.referral_claim('00000000-0000-0000-0000-0000000000e4', (select code from rc), 'dk-ref', 'ip')$$,
  $$values ('rejected'::text, 'self_referral'::text)$$, 'self-referral rejected');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e6', (select code from rc), 'dk-friend', 'ip')$$,
  $$values ('account_required'::text)$$, 'guest cannot claim');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e7', (select code from rc), 'dk-friend', 'ip')$$,
  $$values ('not_new_account'::text)$$, 'old account cannot claim');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e5', (select code from rc), 'dk-weak', 'ip')$$,
  $$values ('device_not_attested'::text)$$, 'unattested device rejected');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e5', (select code from rc), 'dk-ref', 'ip')$$,
  $$values ('referrer_device'::text)$$, 'referee on the referrer''s own device rejected');
select results_eq($$select status from public.referral_claim('00000000-0000-0000-0000-0000000000e5', lower((select code from rc)), 'dk-friend', 'ip')$$,
  $$values ('pending'::text)$$, 'valid claim → pending (code case-insensitive)');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e8', (select code from rc), 'dk-friend', 'ip')$$,
  $$values ('device_already_used'::text)$$, 'second account on the same device rejected');
-- Junk scan does not qualify; the first sellable counted scan rewards both sides.
insert into public.scans (id, user_id, status, photo_paths, currency, region, stage_a_json) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000e5', 'complete', '{a}', 'ILS', 'IL', '{"is_sellable_item": false}'),
  ('30000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000e5', 'complete', '{a}', 'ILS', 'IL', '{"is_sellable_item": true}');
update public.scans set counted = true where id = '30000000-0000-4000-8000-000000000001';
select is((select status from public.referrals where referee_id = '00000000-0000-0000-0000-0000000000e5'), 'pending', 'junk scan does not unlock the reward');
update public.scans set counted = true where id = '30000000-0000-4000-8000-000000000002';
select results_eq($$select status, qualifying_scan_id from public.referrals where referee_id = '00000000-0000-0000-0000-0000000000e5'$$,
  $$values ('rewarded'::text, '30000000-0000-4000-8000-000000000002'::uuid)$$, 'first real scan → rewarded');
select results_eq($$select user_id, referral_lite_balance::int from public.scan_quotas
                     where user_id in ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000e5') order by user_id$$,
  $$values ('00000000-0000-0000-0000-0000000000e4'::uuid, 2), ('00000000-0000-0000-0000-0000000000e5'::uuid, 2)$$, 'both get +2 lite scans');
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e5', (select code from rc), 'dk-friend2', 'ip')$$,
  $$values ('already_claimed'::text)$$, 'a referee claims only once');
-- Monthly cap: with 3 rewarded this month, new claims are refused.
insert into public.referrals (referrer_id, referee_id, referee_device_key, status, rewarded_at) values
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000e2', 'dk-x1', 'rewarded', now()),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000e3', 'dk-x2', 'rewarded', now());
select results_eq($$select reason from public.referral_claim('00000000-0000-0000-0000-0000000000e8', (select code from rc), 'dk-friend2', 'ip')$$,
  $$values ('referrer_monthly_cap'::text)$$, 'max 3 rewarded referrals per month');

-- ── Account deletion ──────────────────────────────────────────────────────────────────────────
insert into public.scans (id, user_id, status, photo_paths, currency, region, stage_a_json, valuation_json, comps_json, front_dhash) values
  ('30000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-0000000000e9', 'complete', '{a}', 'ILS', 'IL',
   '{"brand":"Sony","model":"X","category":"audio","canonical_key":"audio|sony|x|","is_screen_or_stock_photo":false}',
   '{"quickSale":1,"fairPrice":2,"topDollar":3,"effectiveCondition":"good","badge":{"eligible":false,"failed":[]}}', '[]', 42);
select lives_ok($$select public.create_listing('40000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-0000000000e9', '30000000-0000-4000-8000-0000000000d1',
    'Sony X', 'Nice', 100, 'ILS', 'Haifa', 32.8, 35.0, array['40000000-0000-4000-8000-0000000000d1/0.webp'], 'approved', 0::smallint, 5, 10, 10)$$, 'leaver has a listing');
select results_eq($$select listing_id from public.account_delete_listings('00000000-0000-0000-0000-0000000000e9')$$,
  $$values ('40000000-0000-4000-8000-0000000000d1'::uuid)$$, 'account_delete_listings returns the deleted listing ids');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000e9';
select is((select count(*)::int from public.scans where user_id = '00000000-0000-0000-0000-0000000000e9')
        + (select count(*)::int from public.profiles where id = '00000000-0000-0000-0000-0000000000e9')
        + (select count(*)::int from public.revenuecat_entitlements where user_id = '00000000-0000-0000-0000-0000000000e9')
        + (select count(*)::int from public.scan_quotas where user_id = '00000000-0000-0000-0000-0000000000e9')
        + (select count(*)::int from public.photo_hashes where owner_id = '00000000-0000-0000-0000-0000000000e9'), 0,
  'auth delete cascades every user-owned row');

-- my_referral is the only new client-callable RPC; everything else is service-role only.
select is(has_function_privilege('authenticated', 'public.my_referral()', 'execute'), true, 'my_referral callable by clients');
select is(has_function_privilege('authenticated', 'public.referral_claim(uuid, text, text, text)', 'execute'), false, 'referral_claim not client-callable');
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}';
select results_eq($$select pro_status, ad_scans_month, ad_lite_balance, market_region from public.my_billing()$$,
  $$values ('none'::text, 2, 2, 'IL'::text)$$, 'my_billing: own plan + balances');
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
select results_eq($$select pro_status, pack_balance from public.my_billing()$$, $$values ('none'::text, 5)$$, 'my_billing: expired Pro reads as none');
reset role;

select * from finish();
rollback;
