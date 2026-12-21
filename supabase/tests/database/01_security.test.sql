-- RLS lockdown, grants and RPC exposure (spec §5.11). Run: pnpm test:db (supabase test db).
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- 1. RLS is enabled on every table in public.
select is(
  (select array_agg(c.relname::text order by c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  null,
  'every public table has row level security enabled'
);

-- 2. anon has ZERO privileges on any public table or view.
select is(
  (select array_agg(format('%s:%s', c.relname, p.priv) order by c.relname)
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
    where n.nspname = 'public' and c.relkind in ('r','v','m','p')
      and has_table_privilege('anon', c.oid, p.priv)),
  null,
  'anon has zero table access in public'
);

-- 3. No PostGIS/pg_trgm objects leak into public (installed in the extensions schema).
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'spatial_ref_sys'),
  0,
  'spatial_ref_sys is not exposed in public'
);

-- 4. Internal tables are service-role only (authenticated has no privileges).
select is(
  (select array_agg(t order by t) from unnest(array[
      'device_quotas','user_devices','attestation_nonces','app_attest_keys','scan_quotas',
      'revenuecat_entitlements','rc_events_seen','pro_devices','ad_rewards','referrals',
      'rate_limits','service_tokens','item_cache','item_questions','photo_hashes','listing_reports','phone_reveal_log'
    ]) as t
    where has_table_privilege('authenticated', format('public.%I', t), 'SELECT')
       or has_table_privilege('authenticated', format('public.%I', t), 'INSERT')
       or has_table_privilege('authenticated', format('public.%I', t), 'UPDATE')
       or has_table_privilege('authenticated', format('public.%I', t), 'DELETE')),
  null,
  'authenticated cannot touch internal tables'
);

-- 5–6. Clients cannot insert scans or listings directly (Edge Functions only).
select ok(not has_table_privilege('authenticated', 'public.scans', 'INSERT'), 'authenticated cannot insert scans');
select ok(not has_table_privilege('authenticated', 'public.listings', 'INSERT'), 'authenticated cannot insert listings');

-- 7. Snapshot columns are not client-updatable on listings.
select ok(
  not has_column_privilege('authenticated', 'public.listings', 'snap_median', 'UPDATE')
  and has_column_privilege('authenticated', 'public.listings', 'asking_price', 'UPDATE'),
  'authenticated may update asking_price but never snapshot columns'
);

-- 8–9. Internal RPCs are not callable by clients; user RPCs only by authenticated.
select ok(
  not has_function_privilege('anon', 'public.rl_hit(text,int,int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.rl_hit(text,int,int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.similar_photos(bigint,int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.consume_attestation_nonce(text)', 'EXECUTE'),
  'rl_hit / similar_photos / consume_attestation_nonce are service-role only'
);
select ok(
  has_function_privilege('authenticated', 'public.reveal_seller_phone(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.get_seller_card(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.my_quota()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.reveal_seller_phone(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_seller_card(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.my_quota()', 'EXECUTE'),
  'user RPCs are authenticated-only'
);

-- 10. anon querying a table through the API role is denied.
set local role anon;
select throws_ok('select 1 from public.profiles limit 1', '42501', null, 'anon select on profiles is denied');
reset role;

-- 11. Realtime publishes chat messages.
select ok(
  exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'market_messages'),
  'market_messages is in the supabase_realtime publication'
);

-- 12. The five spec pg_cron jobs + Phase 2's upload-grants GC + Phase 3's item-cache GC + the dev-only (seed) 24h temp-scans cleanup.
select set_eq(
  'select jobname::text from cron.job',
  array['rl-gc','nonce-gc','quota-reset','listing-expire','listing-auto-restore','upload-grants-cleanup','item-cache-gc','dev-temp-scans-cleanup'],
  'pg_cron jobs are scheduled'
);

select * from finish();
rollback;
