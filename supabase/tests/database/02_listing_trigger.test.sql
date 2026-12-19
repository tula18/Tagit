-- enforce_listing_snapshot_and_badge: immutable scan snapshot + server-computed deal badge (spec §5.7).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-0000000000a1', 'seller@test.local', 'authenticated', 'authenticated');

insert into public.scans (id, user_id, photo_paths, currency, region)
values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', '{temp-scans/x/front.webp}', 'ILS', 'IL');

-- Helper: insert a listing with given eligibility and asking price; return its badge.
create function pg_temp.make_listing(p_id uuid, p_eligible boolean, p_ask numeric)
returns price_badge language sql as $$
  insert into public.listings (id, user_id, scan_id, snap_category, snap_condition, snap_p25, snap_median, snap_p75,
                               snap_comps_hash, snap_badge_eligible, title, description, asking_price, currency,
                               city, location, photo_paths)
  values (p_id, '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1', 'audio', 'good',
          800, 1000, 1200, 'hash', p_eligible, 'Sony WH-1000XM5', 'desc', p_ask, 'ILS',
          'Tel Aviv', 'SRID=4326;POINT(34.78 32.08)'::geography, '{public-listings/x/0.webp}')
  returning fair_price_badge;
$$;

select is(pg_temp.make_listing('00000000-0000-0000-0000-0000000000c1', true, 850), 'great_deal'::price_badge, 'ask <= 0.85×median → great_deal');
select is(pg_temp.make_listing('00000000-0000-0000-0000-0000000000c2', true, 1100), 'fair'::price_badge, 'ask <= 1.10×median → fair');
select is(pg_temp.make_listing('00000000-0000-0000-0000-0000000000c3', true, 1101), 'none'::price_badge, 'ask > 1.10×median → none');
select is(pg_temp.make_listing('00000000-0000-0000-0000-0000000000c4', false, 500), 'none'::price_badge, 'not badge-eligible → none even when cheap');

-- A client cannot force a badge: it is always recomputed.
update public.listings set fair_price_badge = 'great_deal' where id = '00000000-0000-0000-0000-0000000000c3';
select is((select fair_price_badge from public.listings where id = '00000000-0000-0000-0000-0000000000c3'), 'none'::price_badge,
          'fair_price_badge cannot be set directly');

-- Price changes recompute the badge.
update public.listings set asking_price = 840 where id = '00000000-0000-0000-0000-0000000000c2';
select is((select fair_price_badge from public.listings where id = '00000000-0000-0000-0000-0000000000c2'), 'great_deal'::price_badge,
          'lowering the price recomputes the badge');

-- Snapshot mutation raises.
select throws_ok(
  $$update public.listings set snap_median = 2000 where id = '00000000-0000-0000-0000-0000000000c1'$$,
  'P0001', 'listing_snapshot_immutable', 'updating snap_median raises listing_snapshot_immutable'
);
select throws_ok(
  $$update public.listings set snap_badge_eligible = false where id = '00000000-0000-0000-0000-0000000000c1'$$,
  'P0001', 'listing_snapshot_immutable', 'updating snap_badge_eligible raises listing_snapshot_immutable'
);

-- Badges expire with the 30-day snapshot window.
update public.listings set created_at = now() - interval '31 days', asking_price = 800
 where id = '00000000-0000-0000-0000-0000000000c2';
select is((select fair_price_badge from public.listings where id = '00000000-0000-0000-0000-0000000000c2'), 'none'::price_badge,
          'snapshots older than 30 days lose the badge');

select * from finish();
rollback;
