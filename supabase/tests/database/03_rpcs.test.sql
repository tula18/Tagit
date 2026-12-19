-- Core RPC behaviour (spec §5.10).
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- rl_hit: sliding window allows exactly p_max hits.
select ok(public.rl_hit('test:rl', 3600, 2), 'rl_hit 1/2 allowed');
select ok(public.rl_hit('test:rl', 3600, 2), 'rl_hit 2/2 allowed');
select ok(not public.rl_hit('test:rl', 3600, 2), 'rl_hit 3/2 refused');

-- consume_attestation_nonce: single use, expiry enforced.
insert into public.attestation_nonces (nonce, purpose) values ('n-ok', 'attest');
insert into public.attestation_nonces (nonce, purpose, expires_at) values ('n-old', 'attest', now() - interval '1 minute');
select is(public.consume_attestation_nonce('n-ok'), true, 'fresh nonce is consumed once');
select is(public.consume_attestation_nonce('n-ok'), null, 'nonce cannot be reused');
select is(public.consume_attestation_nonce('n-old'), null, 'expired nonce is rejected');

-- similar_photos: band-indexed Hamming match.
insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-0000000000d1', 'p@test.local', 'authenticated', 'authenticated');
insert into public.photo_hashes (owner_id, dhash) values
  ('00000000-0000-0000-0000-0000000000d1', 1234567890123456789),
  ('00000000-0000-0000-0000-0000000000d1', -1234567890123456789);
-- Flip 3 bits in the low band: distance 3, shares bands b0..b2.
select is(
  (select dist from public.similar_photos(1234567890123456789 # 7, 6) order by dist limit 1),
  3,
  'similar_photos finds a near-duplicate at Hamming distance 3'
);
select is(
  (select count(*)::int from public.similar_photos(0, 6)),
  0,
  'similar_photos ignores unrelated hashes'
);

select * from finish();
rollback;
