-- Price Check metering (3 distinct items/day Free, per account AND device; repeats free; Pro 100),
-- autocomplete from item_cache (region, ≥3 comps, display titles), item_cache_upsert title keeping,
-- Market waitlist opt-in on the caller's profile, and grants (clients can't touch the meter).
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, email, aud, role, is_anonymous, created_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'pc-free@test.local', 'authenticated', 'authenticated', false, now()),
  ('00000000-0000-0000-0000-0000000000f2', null, 'authenticated', 'authenticated', true, now()),
  ('00000000-0000-0000-0000-0000000000f3', 'pc-pro@test.local', 'authenticated', 'authenticated', false, now());
insert into public.revenuecat_entitlements (user_id, entitlement, status, product_id, period_type, expires_at, last_event_id)
values ('00000000-0000-0000-0000-0000000000f3', 'pro', 'active', 'tagit_pro_monthly', 'normal', now() + interval '20 days', 'ev-pc-1');

-- ── item_cache_upsert keeps the display title; autocomplete ─────────────────────────────────────
select lives_ok($$select public.item_cache_upsert('phones|apple|iphone 13|', null, 'phones', 'IL', '[{"p":1},{"p":2},{"p":3},{"p":4}]'::jsonb, 'ILS', 1450, 14, 'Apple iPhone 13')$$, 'upsert with title');
select lives_ok($$select public.item_cache_upsert('phones|apple|iphone 13|', null, 'phones', 'IL', '[{"p":1},{"p":2},{"p":3},{"p":4}]'::jsonb, 'ILS', 1460, 14)$$, 'scan-style upsert without title');
select is((select display_title from public.item_cache where normalized_key = 'phones|apple|iphone 13|' and region = 'IL'), 'Apple iPhone 13', 'title kept when a later upsert has none');
select public.item_cache_upsert('phones|apple|iphone 13|', null, 'phones', 'US', '[{"p":1},{"p":2},{"p":3}]'::jsonb, 'USD', 430, 14, 'Apple iPhone 13');
select public.item_cache_upsert('phones|apple|iphone 12|', null, 'phones', 'IL', '[{"p":1},{"p":2}]'::jsonb, 'ILS', 950, 14, 'Apple iPhone 12');
select public.item_cache_upsert('audio|sony|wh 1000xm5|', null, 'audio', 'IL', '[{"p":1},{"p":2},{"p":3}]'::jsonb, 'ILS', 990, 21, 'Sony WH-1000XM5');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}';
select ok(exists(select 1 from public.price_check_suggest('iphone', 'IL') where key = 'phones|apple|iphone 13|' and title = 'Apple iPhone 13'),
  'suggest: catalog item with its display title');
select ok(not exists(select 1 from public.price_check_suggest('iphone', 'IL') where key = 'phones|apple|iphone 12|'),
  'suggest: items with < 3 comps are hidden');
select results_eq($$select key from public.price_check_suggest('WH-1000', 'IL')$$,
  $$values ('audio|sony|wh 1000xm5|'::text)$$, 'suggest: hyphens normalised like the cache key');
select is_empty($$select * from public.price_check_suggest('i', 'IL')$$, 'suggest needs 2+ characters');
select is_empty($$select * from public.price_check_suggest('%', 'IL')$$, 'LIKE wildcards are stripped');
select results_eq($$select currency::text from public.price_check_suggest('iphone 13', 'US') where key = 'phones|apple|iphone 13|'$$, $$values ('USD'::text)$$, 'US region → USD row');

-- ── Market waitlist ──────────────────────────────────────────────────────────────────────────────
select isnt(public.set_market_waitlist(true), null, 'opt-in returns its timestamp');
select results_eq($$select market_waitlist_opt_in from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'$$, $$values (true)$$, 'opt-in stored on the profile');
select is(public.set_market_waitlist(false), null, 'opt-out clears the timestamp');
set local request.jwt.claims to '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}';
select isnt(public.set_market_waitlist(true), null, 'guests (anonymous users) can opt in too');

-- ── Clients cannot meter themselves ──────────────────────────────────────────────────────────────
select throws_ok($$select * from public.price_check_consume('00000000-0000-0000-0000-0000000000f2', null, 'k', 'IL', 'good', null, null, 3, 100, true)$$,
  '42501', null, 'price_check_consume is service-role only');
select throws_ok($$select * from public.price_checks$$, '42501', null, 'price_checks is not readable by clients');
reset role;

-- ── Metering ─────────────────────────────────────────────────────────────────────────────────────
select results_eq($$select allowed, used, day_limit from public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'a', 'IL', 'good', null, null, 3, 100, false)$$,
  $$values (true, 0, 3)$$, 'peek: nothing used, nothing recorded');
select public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'a', 'IL', 'good', 900, 'fair', 3, 100, true);
select public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'b', 'IL', 'good', null, null, 3, 100, true);
select results_eq($$select allowed, used, repeat from public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'a', 'IL', 'fair', null, null, 3, 100, true)$$,
  $$values (true, 2, true)$$, 'same item again today: allowed, not counted');
select results_eq($$select allowed, used from public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'c', 'IL', 'good', null, null, 3, 100, true)$$,
  $$values (true, 3)$$, 'third distinct item');
select results_eq($$select allowed, used from public.price_check_consume('00000000-0000-0000-0000-0000000000f1', 'dk-pc', 'd', 'IL', 'good', null, null, 3, 100, true)$$,
  $$values (false, 3)$$, 'fourth distinct item refused');
select is((select count(*)::int from public.price_checks where user_id = '00000000-0000-0000-0000-0000000000f1' and normalized_key = 'd'), 0, 'refused check not recorded');
select results_eq($$select allowed, used from public.price_check_consume('00000000-0000-0000-0000-0000000000f2', 'dk-pc', 'd', 'IL', 'good', null, null, 3, 100, false)$$,
  $$values (false, 3)$$, 'a new guest account on the same device inherits the device count');
select results_eq($$select allowed, used from public.price_check_consume('00000000-0000-0000-0000-0000000000f2', 'dk-other', 'd', 'IL', 'good', null, null, 3, 100, false)$$,
  $$values (true, 0)$$, 'that account on another device starts at zero');
select results_eq($$select allowed, pro, day_limit from public.price_check_consume('00000000-0000-0000-0000-0000000000f3', 'dk-pc', 'z', 'IL', 'good', null, null, 3, 100, true)$$,
  $$values (true, true, 100)$$, 'Pro: 100/day cap and not blocked by the shared device');
select results_eq($$select verdict, asking_price from public.price_checks where user_id = '00000000-0000-0000-0000-0000000000f1' and normalized_key = 'a' order by id limit 1$$,
  $$values ('fair'::text, 900.00::numeric)$$, 'verdict + asking price logged');

select * from finish();
rollback;
