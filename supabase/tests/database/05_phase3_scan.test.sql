-- Phase 3 scan RPCs: §8.1 quota order (peek vs consume), atomic finalize (charged once, never on
-- failed Stage A), 30-day repeat dedupe, item_cache exact/GTIN/trigram lookup, first-party sold comps.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

insert into auth.users (id, email, aud, role, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000b1', null, 'authenticated', 'authenticated', true),
  ('00000000-0000-0000-0000-0000000000b2', 'free@test.local', 'authenticated', 'authenticated', false),
  ('00000000-0000-0000-0000-0000000000b3', 'pro@test.local', 'authenticated', 'authenticated', false),
  ('00000000-0000-0000-0000-0000000000b4', 'bad@test.local', 'authenticated', 'authenticated', false);
insert into public.device_quotas (device_key, platform, trust) values
  ('dk-guest', 'android', 'attested'), ('dk-free', 'ios', 'unverified'), ('dk-failed', 'android', 'failed');
insert into public.revenuecat_entitlements (user_id, entitlement, status, expires_at, last_event_id)
values ('00000000-0000-0000-0000-0000000000b3', 'pro', 'active', now() + interval '20 days', 'ev-1');

-- Guest: one lite scan per device; peek never deducts.
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b1', 'dk-guest', false, false)$$,
  $$values ('guest'::text, 'lite'::text)$$, 'anonymous → guest scan (peek)');
select is((select guest_scan_used from public.device_quotas where device_key = 'dk-guest'), false, 'peek does not consume');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b1', 'dk-guest', true, false)$$,
  $$values ('guest'::text)$$, 'guest scan consumed');
select is_empty($$select * from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b1', 'dk-guest', false, false)$$,
  'second guest scan on the device → exhausted');

-- Free account: 3 lifetime (device-bound) then 1 monthly.
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$, $$values ('lifetime_free'::text)$$, 'lifetime 1/3');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$, $$values ('lifetime_free'::text)$$, 'lifetime 2/3');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$, $$values ('lifetime_free'::text)$$, 'lifetime 3/3');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$, $$values ('monthly_free'::text)$$, 'then monthly free');
select is_empty($$select * from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$, 'free exhausted');
update public.scan_quotas set referral_lite_balance = 1, pack_balance = 1 where user_id = '00000000-0000-0000-0000-0000000000b2';
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$,
  $$values ('referral'::text, 'lite'::text)$$, 'referral lite before pack');
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-free', true, false)$$,
  $$values ('pack'::text, 'full'::text)$$, 'pack scan is full tier');

-- DeviceCheck bit: lifetime free skipped (reinstall), monthly still available.
update public.device_quotas set free_consumed_bit = true where device_key = 'dk-guest';
insert into public.user_devices (user_id, device_key) values ('00000000-0000-0000-0000-0000000000b4', 'dk-guest');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b4', 'dk-guest', false, false)$$,
  $$values ('monthly_free'::text)$$, 'free_consumed_bit skips lifetime free');

-- Failed attestation: no free/referral; paid pack still works; allow-list bypasses.
update public.scan_quotas set pack_balance = 1 where user_id = '00000000-0000-0000-0000-0000000000b2';
select is_empty($$select * from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b4', 'dk-failed', false, false)$$,
  'failed device: no free quota');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b4', 'dk-failed', false, true)$$,
  $$values ('lifetime_free'::text)$$, 'App Review allow-list bypasses trust');
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b2', 'dk-failed', false, false)$$,
  $$values ('pack'::text)$$, 'failed device never blocks a paid pack');

-- Pro: 1–60 full, 61–100 lite, then refused.
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b3', null, true, false)$$,
  $$values ('pro'::text, 'full'::text)$$, 'Pro scan 1 is full');
update public.scan_quotas set pro_used_month = 60 where user_id = '00000000-0000-0000-0000-0000000000b3';
select results_eq($$select source, tier from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b3', null, true, false)$$,
  $$values ('pro'::text, 'lite'::text)$$, 'Pro scan 61 is lite');
update public.scan_quotas set pro_used_month = 100 where user_id = '00000000-0000-0000-0000-0000000000b3';
select is_empty($$select * from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b3', null, true, false)$$, 'Pro hard cap 100');
update public.scan_quotas set pro_used_month = 0, month = '2026-01-01' where user_id = '00000000-0000-0000-0000-0000000000b3';
select results_eq($$select source from public.scan_quota_pick('00000000-0000-0000-0000-0000000000b3', null, false, false)$$,
  $$values ('pro'::text)$$, 'stale month rolls over');
select is((select month from public.scan_quotas where user_id = '00000000-0000-0000-0000-0000000000b3'), date_trunc('month', now())::date, 'month reset');

-- finalize_scan_valuation: charged exactly once; failed scans cannot be finalized.
update public.scan_quotas set monthly_free_used = 0, pack_balance = 0, referral_lite_balance = 0 where user_id = '00000000-0000-0000-0000-0000000000b2';
insert into public.scans (id, user_id, device_key, status, stage_a_json, front_dhash, photo_paths, currency, region) values
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'dk-free', 'awaiting_answers', '{"canonical_key":"gaming|sony|ps5|"}', 255, '{a}', 'ILS', 'IL'),
  ('20000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000b2', 'dk-free', 'failed', null, null, '{a}', 'ILS', 'IL');
select results_eq($$select source, charged from public.finalize_scan_valuation('20000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'dk-free', false, '[]', '[]', '{"fair":1}', '{}', 80::smallint)$$,
  $$values ('monthly_free'::text, true)$$, 'finalize charges the monthly free scan');
select results_eq($$select source, charged from public.finalize_scan_valuation('20000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'dk-free', false, '[]', '[]', '{"fair":2}', '{}', 80::smallint)$$,
  $$values ('monthly_free'::text, false)$$, 're-valuation is free (idempotent)');
select is((select status || ':' || counted::text from public.scans where id = '20000000-0000-4000-8000-000000000001'), 'complete:true', 'scan completed + counted');
select throws_ok($$select * from public.finalize_scan_valuation('20000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000b2', 'dk-free', false, '[]', '[]', '{}', '{}', 0::smallint)$$,
  'P0001', 'scan_not_ready', 'failed Stage A scan can never be charged');
select throws_ok($$select * from public.finalize_scan_valuation('20000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000b4', null, false, '[]', '[]', '{}', '{}', 0::smallint)$$,
  'P0001', 'scan_not_found', 'cannot finalize another user''s scan');

-- Staging tester pass (p_tester): recorded as 'tester' / full tier, never charged, no quota touched.
insert into public.scans (id, user_id, device_key, status, stage_a_json, front_dhash, photo_paths, currency, region) values
  ('20000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000b2', 'dk-free', 'awaiting_answers', '{"canonical_key":"gaming|sony|ps5|"}', 999, '{a}', 'ILS', 'IL');
select results_eq($$select source, tier, charged from public.finalize_scan_valuation('20000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000b2', 'dk-free', false, '[]', '[]', '{"fair":1}', '{}', 80::smallint, true)$$,
  $$values ('tester'::text, 'full'::text, false)$$, 'tester finalize: full tier, not charged');
select is((select monthly_free_used from public.scan_quotas where user_id = '00000000-0000-0000-0000-0000000000b2'), 1::smallint, 'tester scan consumed no quota');

-- find_repeat_scan: Hamming ≤ 4 within 30 days, own scans only.
select is(public.find_repeat_scan('00000000-0000-0000-0000-0000000000b2', 255 # 7, 4), '20000000-0000-4000-8000-000000000001'::uuid, 'near-identical photo → repeat');
select is(public.find_repeat_scan('00000000-0000-0000-0000-0000000000b2', 255 # 1023, 4), null, 'different photo → no repeat');
select is(public.find_repeat_scan('00000000-0000-0000-0000-0000000000b4', 255, 4), null, 'other users never match');

-- item_cache: exact, GTIN, trigram ≥ 0.6 within cat|brand.
select public.item_cache_upsert('gaming|sony|playstation 5 slim|disc', '0711719577294', 'gaming', 'IL', '[{"price":1}]', 'ILS', 1500, 14);
select is((select match from public.item_cache_lookup('gaming|sony|playstation 5 slim|disc', null, 'IL')), 'exact', 'exact key hit');
select is((select match from public.item_cache_lookup('gaming|sony|ps5|', '0711719577294', 'IL')), 'gtin', 'GTIN hit');
select is((select match from public.item_cache_lookup('gaming|sony|playstation 5 slim|digital', null, 'IL')), 'trgm', 'trigram hit within cat|brand');
select is_empty($$select * from public.item_cache_lookup('gaming|microsoft|playstation 5 slim|disc', null, 'IL')$$, 'different brand never matches');

select ok(
  not has_function_privilege('authenticated', 'public.scan_quota_pick(uuid, text, boolean, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.item_cache_lookup(text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.find_repeat_scan(uuid, bigint, int)', 'execute'),
  'Phase 3 RPCs are service-role only');

select * from finish();
rollback;
