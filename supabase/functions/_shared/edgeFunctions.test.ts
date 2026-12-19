/**
 * Handler tests for attestation-challenge, attestation-register and upload-url, run against the REAL
 * dev provider factory (MockAttestationAdapter + LocalStorageAdapter) with fake DB/auth deps.
 * Every outbound fetch is recorded: the network-isolation test proves dev flows never leave the machine.
 */
import { assert, assertEquals, assertMatch } from '@std/assert';

import { createChallengeHandler } from '../attestation-challenge/handler.ts';
import { createRegisterHandler, type RegisterDeviceRow } from '../attestation-register/handler.ts';
import { createUploadUrlHandler } from '../upload-url/handler.ts';
import { deviceKey, sha256Hex } from './crypto.ts';
import { loadServerEnv } from './env.ts';
import type { AuthLookup } from './fn.ts';
import { createServerProviders } from './providers/index.ts';

const DEV_ENV: Record<string, string> = {
  APP_ENV: 'dev',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  DEV_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  DEVICE_KEY_PEPPER: 'pepper',
};
const UID = '11111111-1111-4111-8111-111111111111';
const SCAN = '22222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(64);

/** Records every fetch; answers like local Supabase Storage. */
const outbound: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request) => {
  const url = input instanceof Request ? input.url : String(input);
  outbound.push(url);
  return Promise.resolve(
    Response.json({ url: `/object/upload/sign/dev-temp-scans/${new URL(url).pathname.split('/dev-temp-scans/')[1]}?token=tkn` }),
  );
}) as typeof fetch;
addEventListener('unload', () => (globalThis.fetch = realFetch));

function devResolve(over: Record<string, string> = {}) {
  const env = loadServerEnv((k) => ({ ...DEV_ENV, ...over })[k]);
  const providers = createServerProviders(env);
  return () => ({ env, providers });
}

const authAs = (id: string | null): AuthLookup => () => Promise.resolve(id ? { id, isAnonymous: true } : null);
const allow = () => Promise.resolve(true);
const deny = () => Promise.resolve(false);

const post = (fn: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/functions/v1/${fn}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer jwt', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// ---------------- attestation-challenge ----------------
Deno.test('attestation-challenge: issues a 10-minute nonce bound to the user and purpose', async () => {
  const rows: unknown[] = [];
  const h = createChallengeHandler({
    resolve: devResolve(),
    auth: authAs(UID),
    rateLimit: allow,
    insertNonce: (r) => Promise.resolve(void rows.push(r)),
    now: () => Date.parse('2026-12-18T12:00:00Z'),
  });
  const res = await h(post('attestation-challenge', { purpose: 'capture' }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('x-tagit-app-env'), 'dev');
  const body = await res.json();
  assertMatch(body.nonce, /^[A-Za-z0-9_-]{43}$/);
  assertEquals(body.expires_at, '2026-12-18T12:10:00.000Z');
  assertEquals(rows, [{ nonce: body.nonce, purpose: 'capture', user_id: UID, expires_at: body.expires_at }]);
  assertEquals((await (await h(post('attestation-challenge', {}))).json()).nonce.length, 43); // default purpose attest
});

Deno.test('attestation-challenge: 401 / 400 / 429 / 405 / OPTIONS', async () => {
  const deps = { resolve: devResolve(), auth: authAs(UID), rateLimit: allow, insertNonce: () => Promise.resolve() };
  assertEquals((await createChallengeHandler({ ...deps, auth: authAs(null) })(post('x', {}))).status, 401);
  assertEquals((await createChallengeHandler(deps)(post('x', { purpose: 'ad_session' }))).status, 400);
  assertEquals((await createChallengeHandler({ ...deps, rateLimit: deny })(post('x', {}))).status, 429);
  assertEquals((await createChallengeHandler(deps)(new Request('http://x', { method: 'GET' }))).status, 405);
  assertEquals((await createChallengeHandler(deps)(new Request('http://x', { method: 'OPTIONS' }))).status, 200);
  assertEquals((await createChallengeHandler(deps)(post('x', 'not json'))).status, 400);
  assertEquals((await createChallengeHandler(deps)(post('x', '[1]'))).status, 400);
});

Deno.test('handlers fail closed on env guard errors (mock adapters outside dev)', async () => {
  const h = createChallengeHandler({
    resolve: () => devResolve({ APP_ENV: 'beta' })(),
    auth: authAs(UID),
    rateLimit: allow,
    insertNonce: () => Promise.resolve(),
  });
  const res = await h(post('x', {}));
  assertEquals(res.status, 500);
  assertEquals((await res.json()).error.code, 'MISSING_REQUIRED_SECRETS');
});

Deno.test('unexpected errors become a generic 500 (no internals leaked)', async () => {
  const h = createChallengeHandler({
    resolve: devResolve(),
    auth: authAs(UID),
    rateLimit: allow,
    insertNonce: () => Promise.reject(new Error('db password is hunter2')),
  });
  const res = await h(post('x', {}));
  assertEquals(res.status, 500);
  assertEquals(await res.json(), { error: { code: 'INTERNAL', message: 'unexpected error' } });
});

// ---------------- attestation-register ----------------
function registerDeps(over: Partial<Parameters<typeof createRegisterHandler>[0]> = {}) {
  const rows: RegisterDeviceRow[] = [];
  const consumed: string[] = [];
  const deps = {
    resolve: devResolve(),
    auth: authAs(UID),
    rateLimit: allow,
    consumeNonce: (nonce: string) => {
      if (consumed.includes(nonce)) return Promise.resolve(false);
      consumed.push(nonce);
      return Promise.resolve(nonce.startsWith('n-'));
    },
    registerDevice: (row: RegisterDeviceRow) => Promise.resolve(void rows.push(row)).then(() => row.trust),
    ...over,
  };
  return { h: createRegisterHandler(deps), rows };
}

Deno.test('attestation-register: strong tier → attested, server-side device_key, key stored, nonce single-use', async () => {
  const { h, rows } = registerDeps();
  const body = { nonce: 'n-1', platform: 'ios', stable_id: 'dev-device-ios', token: 'mock-attest:strong:n-1', key_id: 'dev-key-ios' };
  const res = await h(post('attestation-register', body));
  assertEquals(await res.json(), { trust: 'attested' });
  assertEquals(rows[0]!.device_key, await deviceKey('pepper', 'ios', 'dev-device-ios'));
  assertEquals(rows[0]!.device_key, await sha256Hex('pepperiosdev-device-ios'));
  assertEquals([rows[0]!.key_id, rows[0]!.public_key_pem], ['dev-key-ios', 'mock-public-key:dev-key-ios']);
  const replay = await h(post('attestation-register', body));
  assertEquals(replay.status, 400);
  assertEquals((await replay.json()).error.code, 'INVALID_NONCE');
});

Deno.test('attestation-register: soft degradation — degraded/emulator/no token/wrong nonce still register', async () => {
  const { h, rows } = registerDeps();
  const send = async (nonce: string, token: string | null) =>
    (await (await h(post('r', { nonce, platform: 'android', stable_id: 'a1b2c3d4e5f6a7b8', token }))).json()).trust;
  assertEquals(await send('n-2', 'mock-attest:degraded:n-2'), 'unverified');
  assertEquals(await send('n-3', 'mock-attest:emulator:n-3'), 'failed');
  assertEquals(await send('n-4', null), 'unverified');
  assertEquals(await send('n-5', 'mock-attest:strong:someone-elses-nonce'), 'failed');
  assertEquals(rows.every((r) => r.key_id === null && r.public_key_pem === null), true);
  assertEquals(new Set(rows.map((r) => r.device_key)).size, 1, 'same device → same device_key');
});

Deno.test('attestation-register: validation, auth, rate limit, missing pepper', async () => {
  const ok = { nonce: 'n-9', platform: 'ios', stable_id: 'dev-device-ios', token: null };
  assertEquals((await registerDeps({ auth: authAs(null) }).h(post('r', ok))).status, 401);
  assertEquals((await registerDeps().h(post('r', { ...ok, platform: 'web' }))).status, 400);
  assertEquals((await registerDeps().h(post('r', { ...ok, stable_id: 'x' }))).status, 400);
  assertEquals((await registerDeps().h(post('r', { ...ok, nonce: 42 }))).status, 400);
  assertEquals((await registerDeps({ rateLimit: deny }).h(post('r', ok))).status, 429);
  const noPepper = registerDeps({ resolve: devResolve({ DEVICE_KEY_PEPPER: '' }) });
  assertEquals((await noPepper.h(post('r', ok))).status, 500);
});

// ---------------- upload-url ----------------
function uploadDeps(over: Partial<Parameters<typeof createUploadUrlHandler>[0]> = {}) {
  const grants: string[] = [];
  const recorded: [string, number][] = [];
  const keys = new Map([['dev-key-ios', { publicKeyPem: 'mock-public-key:dev-key-ios', signCount: 3 }]]);
  const deps = {
    resolve: devResolve(),
    auth: authAs(UID),
    rateLimit: allow,
    grantUpload: (_u: string, scanId: string, slot: string, max: number) => {
      if (grants.filter((g) => g.startsWith(scanId)).length >= max) return Promise.resolve(false);
      grants.push(`${scanId}:${slot}`);
      return Promise.resolve(true);
    },
    attestKeys: {
      get: (k: string) => Promise.resolve(keys.get(k) ?? null),
      record: (k: string, n: number) => {
        recorded.push([k, n]);
        const cur = keys.get(k)!;
        if (n <= cur.signCount) return Promise.resolve(false);
        cur.signCount = n;
        return Promise.resolve(true);
      },
    },
    ...over,
  };
  return { h: createUploadUrlHandler(deps), grants, recorded };
}

const uploadBody = (over: Record<string, unknown> = {}) => JSON.stringify({ scan_id: SCAN, slot: 'front', content_length: 51_234, sha256_hex: SHA, ...over });

Deno.test('upload-url: signed local upload for temp-scans/{uid}/{scan}/{slot}.webp with exact type + length', async () => {
  const { h } = uploadDeps();
  const raw = uploadBody();
  const res = await h(
    post('upload-url', raw, {
      'x-tagit-platform': 'ios',
      'x-tagit-assertion': `mock-assert:strong:${await sha256Hex(raw)}`,
      'x-tagit-key-id': 'dev-key-ios',
    }),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.key, `temp-scans/${UID}/${SCAN}/front.webp`);
  assertEquals(body.upload, {
    url: `http://127.0.0.1:54321/storage/v1/object/upload/sign/dev-temp-scans/${UID}/${SCAN}/front.webp?token=tkn`,
    method: 'PUT',
    headers: { 'content-type': 'image/webp', 'content-length': '51234' },
  });
  assertEquals(body.expires_in, 120);
});

Deno.test('upload-url: 600 KB ceiling (614400 ok, 614401 → 413) and input validation', async () => {
  const { h } = uploadDeps();
  assertEquals((await h(post('u', uploadBody({ content_length: 614_400 })))).status, 200);
  assertEquals((await h(post('u', uploadBody({ content_length: 614_401 })))).status, 413);
  for (const bad of [{ scan_id: 'nope' }, { slot: 'back' }, { content_length: 0 }, { content_length: 1.5 }, { sha256_hex: 'ABC' }]) {
    assertEquals((await h(post('u', uploadBody(bad)))).status, 400, JSON.stringify(bad));
  }
  assertEquals((await uploadDeps({ auth: authAs(null) }).h(post('u', uploadBody()))).status, 401);
  assertEquals((await uploadDeps({ rateLimit: deny }).h(post('u', uploadBody()))).status, 429);
});

Deno.test('upload-url: max 3 URLs per scan_id → 409 on the 4th', async () => {
  const { h } = uploadDeps();
  for (const slot of ['front', 'detail', 'label']) assertEquals((await h(post('u', uploadBody({ slot })))).status, 200);
  const fourth = await h(post('u', uploadBody({ slot: 'front' })));
  assertEquals(fourth.status, 409);
  assertEquals((await fourth.json()).error.code, 'UPLOAD_LIMIT');
});

Deno.test('upload-url: assertion is a soft check — missing / tampered / replayed never blocks; signCount recorded', async () => {
  const { h, recorded } = uploadDeps();
  // no headers at all (simulator / App Review)
  assertEquals((await h(post('u', uploadBody()))).status, 200);
  // assertion signed over a different body
  assertEquals((await h(post('u', uploadBody({ slot: 'detail' }), { 'x-tagit-platform': 'ios', 'x-tagit-assertion': 'mock-assert:strong:deadbeef' }))).status, 200);
  // valid assertion advances the stored counter (3 → 4)
  const raw = uploadBody({ slot: 'label' });
  const headers = { 'x-tagit-platform': 'ios', 'x-tagit-assertion': `mock-assert:strong:${await sha256Hex(raw)}`, 'x-tagit-key-id': 'dev-key-ios' };
  assertEquals((await h(post('u', raw, headers))).status, 200);
  assertEquals(recorded, [['dev-key-ios', 4]]);
});

Deno.test('checkDeviceAssertion: replayed counter is reported as failed', async () => {
  const { checkDeviceAssertion } = await import('./deviceAssertion.ts');
  const { providers } = devResolve()();
  const raw = '{"a":1}';
  const req = post('u', raw, { 'x-tagit-platform': 'ios', 'x-tagit-assertion': `mock-assert:strong:${await sha256Hex(raw)}`, 'x-tagit-key-id': 'k' });
  const keys = { get: () => Promise.resolve({ publicKeyPem: 'p', signCount: 1 }), record: () => Promise.resolve(false) };
  assertEquals(await checkDeviceAssertion(req, raw, providers.attestation, keys), { trust: 'failed', reason: 'sign_count_replay', platform: 'ios' });
  const noPlatform = await checkDeviceAssertion(post('u', raw), raw, providers.attestation, keys);
  assertEquals(noPlatform, { trust: 'unverified', reason: 'no_platform', platform: null });
  const noToken = await checkDeviceAssertion(post('u', raw, { 'x-tagit-platform': 'android' }), raw, providers.attestation, keys);
  assertEquals(noToken.reason, 'no_assertion');
});

// ---------------- network isolation (spec: Phases 0–5 make zero external calls) ----------------
Deno.test('network isolation: every request made by the dev flows above targeted the local stack', () => {
  assert(outbound.length > 0, 'the dev storage adapter was exercised');
  for (const url of outbound) {
    const host = new URL(url).hostname;
    assert(['127.0.0.1', 'localhost', 'kong', '10.0.2.2'].includes(host), `non-local request in dev: ${url}`);
  }
});
