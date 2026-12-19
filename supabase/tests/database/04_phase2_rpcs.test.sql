-- Phase 2 service-role RPCs: upload URL budget, purpose-bound nonces, device registration, signCount replay.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a2', 'b@test.local', 'authenticated', 'authenticated');

-- grant_upload_url: exactly 3 per scan, scan owned by first requester.
select ok(public.grant_upload_url('00000000-0000-0000-0000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'front', 3), 'upload 1/3');
select ok(public.grant_upload_url('00000000-0000-0000-0000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'detail', 3), 'upload 2/3');
select ok(public.grant_upload_url('00000000-0000-0000-0000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'label', 3), 'upload 3/3');
select ok(not public.grant_upload_url('00000000-0000-0000-0000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'front', 3), '4th URL for the scan refused');
select ok(not public.grant_upload_url('00000000-0000-0000-0000-0000000000a2', '10000000-0000-4000-8000-000000000001', 'front', 3), 'another user cannot use the scan_id');
select throws_ok(
  $$select public.grant_upload_url('00000000-0000-0000-0000-0000000000a1', '10000000-0000-4000-8000-000000000002', 'back', 3)$$,
  '23514', null, 'slot is constrained to front/detail/label');

-- consume_nonce_for: purpose + user bound, single use.
insert into public.attestation_nonces (nonce, purpose, user_id) values
  ('p-1', 'attest', '00000000-0000-0000-0000-0000000000a1'),
  ('p-2', 'capture', '00000000-0000-0000-0000-0000000000a1');
select is(public.consume_nonce_for('p-1', 'attest', '00000000-0000-0000-0000-0000000000a2'), null, 'nonce of another user rejected');
select is(public.consume_nonce_for('p-2', 'attest', '00000000-0000-0000-0000-0000000000a1'), null, 'wrong purpose rejected');
select is(public.consume_nonce_for('p-1', 'attest', '00000000-0000-0000-0000-0000000000a1'), true, 'owner consumes nonce');
select is(public.consume_nonce_for('p-1', 'attest', '00000000-0000-0000-0000-0000000000a1'), null, 'nonce single use');

-- register_device: upsert, links user, stores App Attest key, flagged is sticky.
select is(public.register_device('dk-1', 'ios', 'attested', '00000000-0000-0000-0000-0000000000a1', 'key-1', 'PEM', '\x0102'::bytea, null),
  'attested', 'new device registered as attested');
select is((select count(*)::int from public.user_devices where device_key = 'dk-1'), 1, 'user linked to device');
select is((select public_key_pem from public.app_attest_keys where key_id = 'key-1'), 'PEM', 'App Attest key stored');
select is(public.register_device('dk-1', 'ios', 'flagged', '00000000-0000-0000-0000-0000000000a2', null, null, null, true),
  'flagged', 'DeviceCheck abuse bit flags the device');
select is(public.register_device('dk-1', 'ios', 'attested', '00000000-0000-0000-0000-0000000000a1', null, null, null, null),
  'flagged', 'flagged never upgrades back');
select is((select free_consumed_bit from public.device_quotas where device_key = 'dk-1'), true, 'free_consumed_bit kept when unknown');
select is((select count(*)::int from public.user_devices where device_key = 'dk-1'), 2, 'second account on the same device is linked');

-- record_assertion: forward-only counter.
select is(public.record_assertion('key-1', 5), true, 'counter advances');
select is(public.record_assertion('key-1', 5), null, 'same counter replay rejected');

-- privileges: none of the Phase 2 RPCs are callable by app roles.
select ok(
  not has_function_privilege('authenticated', 'public.grant_upload_url(uuid, uuid, text, int)', 'execute')
  and not has_function_privilege('anon', 'public.register_device(text, text, text, uuid, text, text, bytea, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_assertion(text, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.consume_nonce_for(text, text, uuid)', 'execute'),
  'Phase 2 RPCs are service-role only');

select * from finish();
rollback;
