import { assert, assertEquals, assertMatch } from '@std/assert';

import { base64Decode, base64UrlEncode, sha256Hex } from '../../crypto.ts';
import dev from '../../vendor/node-app-attest/fixtures/attestation-development.json' with { type: 'json' };
import prod from '../../vendor/node-app-attest/fixtures/attestation-production.json' with { type: 'json' };
import { AppIntegrityAttestationAdapter, type AppIntegrityConfig, PLAY_SCOPE, playVerdictToTrust } from './appIntegrity.ts';

// Recorded Apple App Attest objects published with node-app-attest@0.0.6 (MIT).
const FIX_BUNDLE = 'io.uebelacker.AppAttestExample';
const FIX_TEAM = 'V8H6LQ9448';
const ASSERTION =
  'omlzaWduYXR1cmVYRzBFAiBB8BGAwkmFCg1M5J0mOYEun0SUN1/lse79/7ypG9WiMQIhAIHvqj7eg59B1PMFX1CN4GMGlsgfFtdL30pHCf7G/dNRcWF1dGhlbnRpY2F0b3JEYXRhWCXKPdw7T3iujcFZbHVrHX0mDSMrNms5PzEbrFbQPRA6rEAAAAAB';
const ASSERTION_PK =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEg69t2YzgcPTLUx8Zgu+rbcikeaEL\n8Ppb+HG0QTIulz8YUB9tgv1pDRruWk87nZC3our56pzIWaqXEbaWyamdzA==\n-----END PUBLIC KEY-----\n';
const ASSERTION_PAYLOAD = '{"subject":"Lorem ipsum","message":"Lorem ipsum dolor sit amet, consectetur adipiscing elit."}';
// The fixture challenges are base64 of the UTF-8 nonce string the app signed.
const nonceOf = (b64: string) => new TextDecoder().decode(base64Decode(b64));

const NOW = Date.parse('2026-12-18T12:00:00Z');

function pem(label: string, der: ArrayBuffer): string {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der)));
  return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;
}

async function keys() {
  const rsa = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const sa = { client_email: 'play@tagit-test.iam.gserviceaccount.com', private_key: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', rsa.privateKey)) };
  return {
    rsaPublic: rsa.publicKey,
    ecPublic: ec.publicKey,
    saB64: btoa(JSON.stringify(sa)),
    p8B64: btoa(pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', ec.privateKey))),
  };
}

async function verifyJwt(jwt: string, key: CryptoKey, alg: 'RS256' | 'ES256') {
  const [h, p, s] = jwt.split('.');
  const ok = await crypto.subtle.verify(
    alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5' } : { name: 'ECDSA', hash: 'SHA-256' },
    key,
    base64Decode(s!) as BufferSource,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return { ok, header: JSON.parse(new TextDecoder().decode(base64Decode(h!))), claims: JSON.parse(new TextDecoder().decode(base64Decode(p!))) };
}

type Route = (req: { url: string; init: RequestInit }) => Response | Promise<Response>;
function fakeFetch(route: Route) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = ((url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(route({ url: String(url), init }));
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function adapter(k: Awaited<ReturnType<typeof keys>>, fetchFn: typeof fetch, over: Partial<AppIntegrityConfig> = {}) {
  return new AppIntegrityAttestationAdapter({
    appleTeamId: FIX_TEAM,
    appleBundleId: FIX_BUNDLE,
    allowAppAttestDevelopment: true,
    appleKeyId: 'KEY123',
    applePrivateKeyP8: k.p8B64,
    androidPackageName: 'app.tagit.mobile',
    playServiceAccountB64: k.saB64,
    fetch: fetchFn,
    now: () => NOW,
    ...over,
  });
}

const k = await keys();
const noNet = fakeFetch(() => {
  throw new Error('no network expected');
});

// ---------------- iOS App Attest ----------------
Deno.test('iOS attestation: recorded development + production objects verify → attested with public key', async () => {
  const a = adapter(k, noNet.fn);
  const d = await a.verifyAttestation({ platform: 'ios', token: dev.attestation, keyId: dev.keyId, challenge: nonceOf(dev.challenge) });
  assertEquals(d.trust, 'attested');
  assertMatch(d.publicKeyPem!, /BEGIN PUBLIC KEY/);
  assert(d.receipt!.length > 1000);
  const p = await adapter(k, noNet.fn, { allowAppAttestDevelopment: false }).verifyAttestation({
    platform: 'ios',
    token: prod.attestation,
    keyId: prod.keyId,
    challenge: nonceOf(prod.challenge),
  });
  assertEquals(p.trust, 'attested');
});

Deno.test('iOS attestation fails closed (→ failed) on wrong nonce, key id, app id, dev env, or missing key id', async () => {
  const a = adapter(k, noNet.fn);
  const base = { platform: 'ios' as const, token: dev.attestation, keyId: dev.keyId, challenge: nonceOf(dev.challenge) };
  const reasons = [
    (await a.verifyAttestation({ ...base, challenge: 'another-nonce' })).reason,
    (await a.verifyAttestation({ ...base, keyId: prod.keyId })).reason,
    (await adapter(k, noNet.fn, { appleBundleId: 'app.tagit.mobile' }).verifyAttestation(base)).reason,
    (await adapter(k, noNet.fn, { allowAppAttestDevelopment: false }).verifyAttestation(base)).reason,
    (await a.verifyAttestation({ ...base, token: 'bm90LWNib3I=' })).reason,
  ];
  assertEquals(reasons, [
    'app_attest: nonce does not match',
    'app_attest: keyId does not match',
    'app_attest: appId does not match',
    'app_attest: development environment is not allowed',
    'app_attest: invalid attestation',
  ]);
  assertEquals((await a.verifyAttestation({ ...base, keyId: undefined })).reason, 'missing_key_id');
});

Deno.test('iOS assertion: valid signature advances signCount; replayed counter and unknown key degrade', async () => {
  const a = adapter(k, noNet.fn);
  const ok = await a.verifyAssertion({ platform: 'ios', token: ASSERTION, keyId: 'k', requestHash: ASSERTION_PAYLOAD, publicKeyPem: ASSERTION_PK, prevSignCount: 0 });
  assertEquals(ok, { trust: 'attested', signCount: 1 });
  const replay = await a.verifyAssertion({ platform: 'ios', token: ASSERTION, keyId: 'k', requestHash: ASSERTION_PAYLOAD, publicKeyPem: ASSERTION_PK, prevSignCount: 1 });
  assertEquals(replay, { trust: 'failed', reason: 'app_attest: invalid signCount' });
  const tampered = await a.verifyAssertion({ platform: 'ios', token: ASSERTION, keyId: 'k', requestHash: 'other-body-hash', publicKeyPem: ASSERTION_PK });
  assertEquals(tampered.trust, 'failed');
  assertEquals(await a.verifyAssertion({ platform: 'ios', token: ASSERTION, requestHash: 'x' }), { trust: 'unverified', reason: 'unknown_key' });
});

// ---------------- Android Play Integrity ----------------
function verdict(over: Record<string, unknown> = {}, hash = 'HASH') {
  return {
    tokenPayloadExternal: {
      requestDetails: { requestPackageName: 'app.tagit.mobile', requestHash: hash, timestampMillis: String(NOW - 2_000) },
      appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: 'app.tagit.mobile' },
      deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
      ...over,
    },
  };
}

function playRoutes(decode: () => Response) {
  return fakeFetch(({ url }) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
    if (url === 'https://playintegrity.googleapis.com/v1/app.tagit.mobile:decodeIntegrityToken') return decode();
    throw new Error(`unexpected ${url}`);
  });
}

Deno.test('Play Integrity: service-account JWT is RS256-signed with the playintegrity scope; access token cached', async () => {
  const hash = await sha256Hex('nonce-1');
  const f = playRoutes(() => Response.json(verdict({}, hash)));
  const a = adapter(k, f.fn);
  assertEquals((await a.verifyAttestation({ platform: 'android', token: 'tok', challenge: 'nonce-1' })).trust, 'attested');
  assertEquals((await a.verifyAssertion({ platform: 'android', token: 'tok', requestHash: hash })).trust, 'attested');

  const tokenCalls = f.calls.filter((c) => c.url.includes('oauth2'));
  assertEquals(tokenCalls.length, 1, 'access token reused');
  const form = new URLSearchParams(String(tokenCalls[0]!.init.body));
  assertEquals(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const jwt = await verifyJwt(form.get('assertion')!, k.rsaPublic, 'RS256');
  assert(jwt.ok, 'JWT signature verifies with the service-account public key');
  assertEquals(jwt.header.alg, 'RS256');
  assertEquals(jwt.claims.scope, PLAY_SCOPE);
  assertEquals(jwt.claims.iss, 'play@tagit-test.iam.gserviceaccount.com');
  assertEquals(jwt.claims.exp - jwt.claims.iat, 3600);

  const decode = f.calls.find((c) => c.url.includes('playintegrity'))!;
  assertEquals((decode.init.headers as Record<string, string>).authorization, 'Bearer ya29.test');
  assertEquals(JSON.parse(String(decode.init.body)), { integrity_token: 'tok' });
});

Deno.test('Play Integrity: 400 → failed (forged token), outage → unverified (soft)', async () => {
  const bad = adapter(k, playRoutes(() => new Response('bad', { status: 400 })).fn);
  assertEquals(await bad.verifyAssertion({ platform: 'android', token: 't', requestHash: 'h' }), { trust: 'failed', reason: 'invalid_token' });
  const down = adapter(k, playRoutes(() => new Response('unavailable', { status: 503 })).fn);
  assertEquals(await down.verifyAssertion({ platform: 'android', token: 't', requestHash: 'h' }), { trust: 'unverified', reason: 'provider_unavailable' });
  const noToken = adapter(k, fakeFetch(() => new Response('denied', { status: 401 })).fn);
  assertEquals((await noToken.verifyAssertion({ platform: 'android', token: 't', requestHash: 'h' })).trust, 'unverified');
});

Deno.test('Play verdict → trust mapping', () => {
  const e = { packageName: 'app.tagit.mobile', requestHash: 'HASH', nowMs: NOW };
  const p = (over: Record<string, unknown> = {}) => verdict(over).tokenPayloadExternal;
  assertEquals(playVerdictToTrust(p(), e), { trust: 'attested' });
  assertEquals(playVerdictToTrust(p({ deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_STRONG_INTEGRITY'] } }), e).trust, 'attested');
  assertEquals(playVerdictToTrust(p({ deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY'] } }), e), {
    trust: 'unverified',
    reason: 'basic_integrity_only',
  });
  assertEquals(playVerdictToTrust(p({ deviceIntegrity: {} }), e).reason, 'no_device_integrity');
  assertEquals(playVerdictToTrust(p({ appIntegrity: { appRecognitionVerdict: 'UNRECOGNIZED_VERSION' } }), e).reason, 'app_not_recognized');
  assertEquals(playVerdictToTrust(p(), { ...e, requestHash: 'OTHER' }).reason, 'request_hash_mismatch');
  assertEquals(playVerdictToTrust(p(), { ...e, packageName: 'com.evil' }).reason, 'package_mismatch');
  assertEquals(playVerdictToTrust(p(), { ...e, nowMs: NOW + 10 * 60_000 }).reason, 'stale_token');
  assertEquals(playVerdictToTrust({}, e).reason, 'package_mismatch');
  assertEquals(
    playVerdictToTrust({ requestDetails: { requestPackageName: 'app.tagit.mobile', requestHash: 'HASH', timestampMillis: 'x' } }, e).reason,
    'stale_token',
  );
});

// ---------------- Apple DeviceCheck two bits ----------------
Deno.test('DeviceCheck: ES256 JWT with kid; bits parsed; never-set device and errors handled', async () => {
  const responses = [
    Response.json({ bit0: true, bit1: false, last_update_time: '2026-11' }),
    new Response('Failed to find bit state'),
    new Response('nope', { status: 401 }),
  ];
  const f = fakeFetch(() => responses.shift() ?? new Response(null, { status: 200 }));
  const a = adapter(k, f.fn);
  assertEquals(await a.queryDeviceFlags('dc-token'), { freeTrialConsumed: true, abuseFlag: false });
  assertEquals(await a.queryDeviceFlags('dc-token'), { freeTrialConsumed: false, abuseFlag: false });
  assertEquals(await a.queryDeviceFlags('dc-token'), null);
  assertEquals(await a.updateDeviceFlags('dc-token', { freeTrialConsumed: true, abuseFlag: true }), true);

  assertEquals(f.calls[0]!.url, 'https://api.devicecheck.apple.com/v1/query_two_bits');
  assertEquals(f.calls[3]!.url, 'https://api.devicecheck.apple.com/v1/update_two_bits');
  const upd = JSON.parse(String(f.calls[3]!.init.body));
  assertEquals([upd.device_token, upd.bit0, upd.bit1, upd.timestamp], ['dc-token', true, true, NOW]);
  const jwt = await verifyJwt(String((f.calls[0]!.init.headers as Record<string, string>).authorization).slice(7), k.ecPublic, 'ES256');
  assert(jwt.ok, 'ES256 signature verifies with the P8 public key');
  assertEquals([jwt.header.alg, jwt.header.kid, jwt.claims.iss], ['ES256', 'KEY123', FIX_TEAM]);

  const broken = adapter(k, fakeFetch(() => Promise.reject(new Error('offline')) as unknown as Response).fn);
  assertEquals(await broken.queryDeviceFlags('t'), null);
  assertEquals(await broken.updateDeviceFlags('t', { freeTrialConsumed: false, abuseFlag: false }), false);
});

Deno.test('base64url helper round-trips', () => {
  assertEquals(new TextDecoder().decode(base64Decode(base64UrlEncode('tagit?>'))), 'tagit?>');
});
