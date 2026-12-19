/**
 * Phase 5 gate (Deno side): RevenueCat HMAC + replay/skew rejection, AdMob SSV ECDSA (DER → P1363,
 * key rotation, caching) + dev HMAC, transaction_id idempotency through the handler, referral and
 * ad-session gating, and the account-delete storage wipe. The DB-side rules (dedupe, ordering, caps,
 * referral abuse, cascade) are proven in supabase/tests/database/07_phase5_monetization.test.sql.
 */
import { assert, assertEquals, assertFalse } from '@std/assert';

import { base64UrlEncode, sha256Hex } from '../crypto.ts';
import { loadServerEnv } from '../env.ts';
import type { AuthUser } from '../fn.ts';
import { createServerProviders } from '../providers/index.ts';
import { AdMobSsvAdapter } from '../providers/real/billing/admob.ts';
import { RevenueCatBillingAdapter } from '../providers/real/billing/revenuecat.ts';
import type { SignedUpload, StorageAdapter } from '../providers/types.ts';
import {
  type BillingDeps,
  createAccountDeleteHandler,
  createAdMobSsvHandler,
  createAdSessionHandler,
  createProDeviceHandler,
  createReferralClaimHandler,
  createRevenueCatWebhookHandler,
  SUBSCRIPTION_NOTICE,
  supabaseUserId,
} from './handlers.ts';
import {
  derToP1363,
  p1363ToDer,
  parseRcSignatureHeader,
  parseSsvQuery,
  signDevSsv,
  signRcWebhook,
  timingSafeEqual,
  verifyDevSsv,
  verifyEcdsaSsv,
  verifyRcWebhook,
} from './signatures.ts';
import type { AdRewardStatus, BillingStore, QuotaRow, RcEventInput } from './store.ts';

const UID = '11111111-1111-4111-8111-111111111111';
const RC_SECRET = 'rc-dev-secret';
const SSV_SECRET = 'ssv-dev-secret';
const NOW = Date.parse('2026-12-19T12:00:00Z');
const enc = new TextEncoder();

// ── Signatures ─────────────────────────────────────────────────────────────────────────────────

Deno.test('RC HMAC: valid signature accepted; tampered body, wrong secret, skew and malformed rejected', async () => {
  const body = enc.encode('{"event":{"id":"e1"}}');
  const t = NOW / 1000;
  const header = await signRcWebhook(RC_SECRET, body, t);
  assertEquals(await verifyRcWebhook(RC_SECRET, body, header, NOW), { valid: true });
  assertEquals((await verifyRcWebhook(RC_SECRET, enc.encode('{"event":{"id":"e2"}}'), header, NOW)).reason, 'bad_signature');
  assertEquals((await verifyRcWebhook('other', body, header, NOW)).reason, 'bad_signature');
  assertEquals((await verifyRcWebhook('', body, header, NOW)).reason, 'bad_signature', 'missing secret never verifies');
  // Replay: the same signed request 301 s later (or 301 s early) is refused.
  assertEquals((await verifyRcWebhook(RC_SECRET, body, header, NOW + 301_000)).reason, 'stale_timestamp');
  assertEquals((await verifyRcWebhook(RC_SECRET, body, header, NOW - 301_000)).reason, 'stale_timestamp');
  assertEquals((await verifyRcWebhook(RC_SECRET, body, header, NOW + 299_000)).valid, true);
  assertEquals((await verifyRcWebhook(RC_SECRET, body, null, NOW)).reason, 'malformed');
  assertEquals((await verifyRcWebhook(RC_SECRET, body, 'v1=abc', NOW)).reason, 'malformed');
  // Re-timestamping a captured signature does not help: t is inside the MAC.
  const forged = header.replace(/^t=\d+/, `t=${t + 100}`);
  assertEquals((await verifyRcWebhook(RC_SECRET, body, forged, NOW)).reason, 'bad_signature');
});

Deno.test('RC HMAC: secret rotation (several v1 values) and header parsing', async () => {
  const body = enc.encode('x');
  const good = (await signRcWebhook(RC_SECRET, body, NOW / 1000)).split('v1=')[1]!;
  const header = `t=${NOW / 1000}, v1=${'0'.repeat(64)}, v1=${good}`;
  assertEquals((await verifyRcWebhook(RC_SECRET, body, header, NOW)).valid, true);
  assertEquals(parseRcSignatureHeader(header)?.v1.length, 2);
  assertEquals(parseRcSignatureHeader('t=abc,v1=' + 'a'.repeat(64)), null);
  assert(timingSafeEqual('abc', 'abc'));
  assertFalse(timingSafeEqual('abc', 'abd'));
  assertFalse(timingSafeEqual('abc', 'ab'));
});

async function googleKeyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { pair, base64: btoa(String.fromCharCode(...spki)) };
}

/** A Google-shaped SSV callback: DER signature, URL-safe base64, signature then key_id last. */
async function googleCallback(priv: CryptoKey, keyId: number, params: Record<string, string>) {
  const message = new URLSearchParams(params).toString();
  const p1363 = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, enc.encode(message)));
  return `${message}&signature=${base64UrlEncode(p1363ToDer(p1363))}&key_id=${keyId}`;
}

const ssvParams = (over: Record<string, string> = {}) => ({
  ad_network: '5450213213286189855',
  ad_unit: '1234567890',
  custom_data: 'session-1',
  reward_amount: '1',
  reward_item: 'lite_scan',
  timestamp: String(NOW - 5_000),
  transaction_id: 'tx-1',
  user_id: UID,
  ...over,
});

Deno.test('SSV ECDSA: DER → P1363 verification over the raw query; tamper / wrong key rejected', async () => {
  const { pair, base64 } = await googleKeyPair();
  const raw = await googleCallback(pair.privateKey, 3335741209, ssvParams());
  const q = parseSsvQuery(raw)!;
  assertEquals(q.keyId, '3335741209');
  assertEquals(q.params.get('transaction_id'), 'tx-1');
  assert(await verifyEcdsaSsv(q, [{ keyId: 3335741209, base64 }]));
  assertFalse(await verifyEcdsaSsv(parseSsvQuery(raw.replace('reward_amount=1', 'reward_amount=9'))!, [{ keyId: 3335741209, base64 }]), 'tampered param');
  assertFalse(await verifyEcdsaSsv(q, [{ keyId: 1, base64 }]), 'unknown key id');
  const other = await googleKeyPair();
  assertFalse(await verifyEcdsaSsv(q, [{ keyId: 3335741209, base64: other.base64 }]), 'other key');
  assertFalse(await verifyEcdsaSsv({ ...q, signature: 'AAAA' }, [{ keyId: 3335741209, base64 }]), 'garbage signature never throws');
  assertEquals(parseSsvQuery('a=1&b=2'), null, 'unsigned');
  assertEquals(parseSsvQuery('signature=x&key_id=1'), null, 'nothing signed');
});

Deno.test('DER ↔ P1363 round-trip incl. high-bit and short integers', () => {
  for (const sig of [new Uint8Array(64).fill(0xff), Uint8Array.from({ length: 64 }, (_, i) => (i === 0 || i === 32 ? 0 : i + 1)), new Uint8Array(64).fill(1)]) {
    assertEquals(derToP1363(p1363ToDer(sig)), sig);
  }
});

Deno.test('AdMobSsvAdapter: Google keys fetched once and cached 24h, refetched on an unknown key id', async () => {
  const a = await googleKeyPair();
  const b = await googleKeyPair();
  let served = [{ keyId: 1, base64: a.base64 }];
  const fetched: string[] = [];
  let now = NOW;
  const adapter = new AdMobSsvAdapter({
    fetch: (u) => (fetched.push(String(u)), Promise.resolve(Response.json({ keys: served }))),
    now: () => now,
  });
  assert(await adapter.verifySsv(await googleCallback(a.pair.privateKey, 1, ssvParams())));
  assert(await adapter.verifySsv(await googleCallback(a.pair.privateKey, 1, ssvParams({ transaction_id: 'tx-2' }))));
  assertEquals(fetched, ['https://www.gstatic.com/admob/reward/verifier-keys.json'], 'cached');
  served = [{ keyId: 1, base64: a.base64 }, { keyId: 2, base64: b.base64 }];
  assert(await adapter.verifySsv(await googleCallback(b.pair.privateKey, 2, ssvParams())), 'rotated key picked up');
  assertEquals(fetched.length, 2);
  now += 25 * 3600_000;
  await adapter.verifySsv(await googleCallback(a.pair.privateKey, 1, ssvParams()));
  assertEquals(fetched.length, 3, 'refreshed after 24h');
  assertFalse(await adapter.verifySsv('no-signature=1'));
});

Deno.test('dev SSV HMAC: accepted with the dev secret only', async () => {
  const raw = await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams()).toString());
  assert(await verifyDevSsv(SSV_SECRET, parseSsvQuery(raw)!));
  assertFalse(await verifyDevSsv('other', parseSsvQuery(raw)!));
  assertFalse(await verifyDevSsv('', parseSsvQuery(raw)!));
  assertFalse(await verifyDevSsv(SSV_SECRET, { ...parseSsvQuery(raw)!, keyId: '1' }), 'dev path needs the dev key id');
});

Deno.test('RevenueCat REST v2 fallback: active entitlements → max expiry; 404 → inactive', async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const mk = (res: Response, pro = '') =>
    new RevenueCatBillingAdapter({
      webhookSecret: 's',
      restV2Key: 'sk_test',
      projectId: 'proj1',
      proEntitlementId: pro,
      fetch: (u, init) => (seen.push({ url: String(u), auth: new Headers(init?.headers).get('authorization') }), Promise.resolve(res)),
    });
  const exp = Date.parse('2027-01-19T00:00:00Z');
  const recorded = { object: 'list', items: [{ object: 'customer.active_entitlement', entitlement_id: 'entlPRO', expires_at: exp }] };
  assertEquals(await mk(Response.json(recorded)).fetchActiveEntitlement(UID), { active: true, expiresAt: '2027-01-19T00:00:00.000Z' });
  assertEquals(seen[0], { url: `https://api.revenuecat.com/v2/projects/proj1/customers/${UID}/active_entitlements`, auth: 'Bearer sk_test' });
  assertEquals(await mk(Response.json(recorded), 'entlOTHER').fetchActiveEntitlement(UID), { active: false, expiresAt: null });
  assertEquals(await mk(new Response('', { status: 404 })).fetchActiveEntitlement(UID), { active: false, expiresAt: null });
  assertEquals((await mk(Response.json({ items: [{ entitlement_id: 'x', expires_at: null }] })).fetchActiveEntitlement(UID)).expiresAt, null, 'lifetime');
});

// ── Handlers ───────────────────────────────────────────────────────────────────────────────────

class MemoryBillingStore implements BillingStore {
  rcSeen = new Set<string>();
  rcEvents: RcEventInput[] = [];
  pro = false;
  quotaRow: QuotaRow | null = { month: '2026-12-01', ad_views_month: 0, ad_scans_month: 0, market_region: 'IL' };
  sessions = new Set<string>();
  rewards = new Map<string, AdRewardStatus>();
  claims: { referee: string; code: string; deviceKey: string; ip: string }[] = [];
  claimResult: { status: 'pending' | 'rewarded' | 'rejected'; reason: string | null } = { status: 'pending', reason: null };
  listings = ['55555555-5555-4555-8555-555555555555'];
  deletedUser: string | null = null;
  replaced: [string, string][] = [];

  applyRcEvent(e: RcEventInput) {
    if (this.rcSeen.has(e.eventId)) return Promise.resolve('duplicate' as const);
    this.rcSeen.add(e.eventId);
    this.rcEvents.push(e);
    return Promise.resolve(e.isPack ? ('pack_credited' as const) : ('applied' as const));
  }
  hasActivePro() {
    return Promise.resolve(this.pro);
  }
  quota() {
    return Promise.resolve(this.quotaRow);
  }
  issueAdSession() {
    const s = `sess-${this.sessions.size + 1}`;
    this.sessions.add(s);
    return Promise.resolve({ ad_session: s, expires_at: new Date(NOW + 1800_000).toISOString() });
  }
  applyAdReward(tx: string, _u: string, session: string) {
    if (this.rewards.has(tx)) return Promise.resolve({ status: 'duplicate' as const, ad_views: 1, ad_scans: 0, views_per_scan: 2 });
    if (!this.sessions.delete(session)) return Promise.resolve({ status: 'bad_session' as const, ad_views: 0, ad_scans: 0, views_per_scan: 0 });
    this.rewards.set(tx, 'counted');
    return Promise.resolve({ status: 'counted' as const, ad_views: 1, ad_scans: 0, views_per_scan: 2 });
  }
  claimReferral(referee: string, code: string, deviceKey: string, ip: string) {
    this.claims.push({ referee, code, deviceKey, ip });
    return Promise.resolve(this.claimResult);
  }
  proDeviceReplace(_u: string, newKey: string, old: string) {
    this.replaced.push([newKey, old]);
    return Promise.resolve(old === 'aaaaaaaaaaaa' ? ('ok' as const) : old === 'bbbbbbbbbbbb' ? ('swap_limit' as const) : ('not_found' as const));
  }
  proDevices() {
    return Promise.resolve([{ device_id: 'cccccccccccc', platform: 'ios' as const, first_seen: 'a', last_seen: 'b' }]);
  }
  deleteListings() {
    return Promise.resolve(this.listings);
  }
  deleteAuthUser(u: string) {
    this.deletedUser = u;
    return Promise.resolve();
  }
}

class MemoryStorage implements StorageAdapter {
  readonly name = 'MemoryStorage';
  readonly isMock = true;
  objects = new Set<string>();
  createSignedUpload(): Promise<SignedUpload> {
    throw new Error('unused');
  }
  signedGetUrl(k: string) {
    return Promise.resolve(k);
  }
  getObject() {
    return Promise.resolve(null);
  }
  copy() {
    return Promise.resolve();
  }
  deletePrefix(prefix: string) {
    let n = 0;
    for (const k of [...this.objects]) if (k.startsWith(prefix) && this.objects.delete(k)) n++;
    return Promise.resolve(n);
  }
  publicUrl(k: string) {
    return k;
  }
}

function setup(opts: { user?: AuthUser | null; rateOk?: boolean } = {}) {
  const env = loadServerEnv((k) =>
    ({
      APP_ENV: 'dev',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
      DEVICE_KEY_PEPPER: 'pepper',
      DEV_RC_WEBHOOK_SECRET: RC_SECRET,
      DEV_SSV_SIGNING_SECRET: SSV_SECRET,
    })[k]
  );
  const providers = createServerProviders(env);
  const storage = new MemoryStorage();
  providers.storage = storage;
  const events: string[] = [];
  const logs: string[] = [];
  providers.telemetry = { name: 'MemTel', isMock: true, event: (n) => void events.push(n), error: (e) => void events.push(`error:${e}`) };
  const realRevoke = providers.auth.revokeAppleToken;
  providers.auth = { ...providers.auth, revokeAppleToken: (u) => (logs.push(`revoke:${u}`), realRevoke(u)) };
  const store = new MemoryBillingStore();
  const user = opts.user === undefined ? { id: UID, isAnonymous: false, email: 'me@test.local' } : opts.user;
  const deps: BillingDeps = {
    resolve: () => ({ env, providers }),
    auth: () => Promise.resolve(user),
    store,
    rateLimit: () => Promise.resolve(opts.rateOk ?? true),
    attestKeys: { get: () => Promise.resolve(null), record: () => Promise.resolve(true) },
    now: () => NOW,
  };
  return { deps, store, storage, events, logs, providers };
}

async function post(handler: (r: Request) => Promise<Response>, body: unknown, tier: 'strong' | 'degraded' | null = 'strong', extra: Record<string, string> = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': '79.177.10.20', ...extra };
  if (tier) {
    headers['x-tagit-platform'] = 'android';
    headers['x-tagit-device'] = 'stable-device-0001';
    headers['x-tagit-assertion'] = `mock-assert:${tier}:${await sha256Hex(raw)}`;
  }
  const res = await handler(new Request('http://x/fn', { method: 'POST', headers, body: raw }));
  return { status: res.status, json: await res.json() };
}

const rcBody = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    api_version: '1.0',
    event: {
      id: 'evt-1',
      type: 'INITIAL_PURCHASE',
      app_user_id: UID,
      aliases: [UID],
      entitlement_ids: ['pro'],
      product_id: 'tagit_pro_annual',
      period_type: 'TRIAL',
      store: 'APP_STORE',
      expiration_at_ms: NOW + 7 * 86_400_000,
      event_timestamp_ms: NOW - 1000,
      ...over,
    },
  });

Deno.test('revenuecat-webhook: signed event applied; replay is a 200 duplicate; bad signature 401 and nothing stored', async () => {
  const { deps, store } = setup();
  const h = createRevenueCatWebhookHandler(deps);
  const body = rcBody();
  const sig = await signRcWebhook(RC_SECRET, enc.encode(body), NOW / 1000);
  const first = await post(h, body, null, { 'x-revenuecat-webhook-signature': sig });
  assertEquals(first, { status: 200, json: { ok: true, result: 'applied' } });
  assertEquals(store.rcEvents[0], {
    eventId: 'evt-1',
    type: 'INITIAL_PURCHASE',
    appUserId: UID,
    entitlement: 'pro',
    productId: 'tagit_pro_annual',
    periodType: 'TRIAL',
    store: 'APP_STORE',
    expiresAt: new Date(NOW + 7 * 86_400_000).toISOString(),
    eventTsMs: NOW - 1000,
    isPack: false,
  });
  assertEquals((await post(h, body, null, { 'x-revenuecat-webhook-signature': sig })).json.result, 'duplicate', 'replayed delivery is idempotent');

  const tampered = rcBody({ id: 'evt-2', type: 'EXPIRATION' });
  assertEquals((await post(h, tampered, null, { 'x-revenuecat-webhook-signature': sig })).status, 401);
  const stale = await signRcWebhook(RC_SECRET, enc.encode(tampered), NOW / 1000 - 600);
  assertEquals((await post(h, tampered, null, { 'x-revenuecat-webhook-signature': stale })).json.error.message, 'stale_timestamp');
  assertEquals((await post(h, tampered, null)).status, 401, 'no signature header');
  assertEquals(store.rcEvents.length, 1);
});

Deno.test('revenuecat-webhook: pack SKU flagged; anonymous RC id resolved through aliases', async () => {
  const { deps, store } = setup();
  const h = createRevenueCatWebhookHandler(deps);
  const body = rcBody({ id: 'evt-pack', type: 'NON_RENEWING_PURCHASE', product_id: 'tagit_scan_pack_5', entitlement_ids: null, app_user_id: '$RCAnonymousID:abc' });
  const r = await post(h, body, null, { 'x-revenuecat-webhook-signature': await signRcWebhook(RC_SECRET, enc.encode(body), NOW / 1000) });
  assertEquals(r.json.result, 'pack_credited');
  assertEquals(store.rcEvents[0]!.appUserId, UID);
  assertEquals(store.rcEvents[0]!.entitlement, null);
  assertEquals(supabaseUserId({ app_user_id: '$RCAnonymousID:x', original_app_user_id: 'nope' }), null);
  const bad = JSON.stringify({ event: { type: 'X' } });
  assertEquals((await post(h, bad, null, { 'x-revenuecat-webhook-signature': await signRcWebhook(RC_SECRET, enc.encode(bad), NOW / 1000) })).status, 400);
});

Deno.test('ad-session: signed-in, attested, not Pro, under the monthly cap', async () => {
  let s = setup();
  const ok = await post(createAdSessionHandler(s.deps), {});
  assertEquals(ok.status, 200);
  assertEquals({ ...ok.json, expires_at: undefined }, { ad_session: 'sess-1', expires_at: undefined, user_id: UID, views_per_scan: 2, ad_views_month: 0, ad_scans_month: 0 });
  assertEquals((await post(createAdSessionHandler(s.deps), {}, 'degraded')).json.error.code, 'DEVICE_NOT_ATTESTED');
  assertEquals((await post(createAdSessionHandler(s.deps), {}, null)).json.error.code, 'DEVICE_NOT_ATTESTED');
  s.store.pro = true;
  assertEquals((await post(createAdSessionHandler(s.deps), {})).json.error.code, 'PRO_AD_FREE');
  s.store.pro = false;
  s.store.quotaRow = { month: '2026-12-01', ad_views_month: 4, ad_scans_month: 2, market_region: 'IL' };
  assertEquals((await post(createAdSessionHandler(s.deps), {})).json.error.code, 'AD_MONTHLY_CAP');
  s.store.quotaRow = { month: '2026-11-01', ad_views_month: 4, ad_scans_month: 2, market_region: 'US' };
  const rolled = await post(createAdSessionHandler(s.deps), {});
  assertEquals([rolled.json.ad_scans_month, rolled.json.views_per_scan], [0, 1], 'last month’s counters do not block; US = 1 view');
  s = setup({ user: { id: UID, isAnonymous: true } });
  assertEquals((await post(createAdSessionHandler(s.deps), {})).json.error.code, 'AUTH_REQUIRED');
  s = setup({ rateOk: false });
  assertEquals((await post(createAdSessionHandler(s.deps), {})).status, 429);
  s = setup({ user: null });
  assertEquals((await post(createAdSessionHandler(s.deps), {})).status, 401);
});

async function ssvGet(h: (r: Request) => Promise<Response>, rawQuery: string) {
  const res = await h(new Request(`http://x/admob-ssv?${rawQuery}`, { method: 'GET' }));
  return { status: res.status, json: await res.json() };
}

Deno.test('admob-ssv: dev-signed reward applied once; duplicate transaction_id idempotent; stale → 200 no reward', async () => {
  const { deps, store } = setup();
  const h = createAdMobSsvHandler(deps);
  const session = (await store.issueAdSession()).ad_session;
  const signed = await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams({ custom_data: session })).toString());
  assertEquals(await ssvGet(h, signed), { status: 200, json: { ok: true, status: 'counted', ad_views: 1, ad_scans: 0, views_per_scan: 2 } });
  assertEquals((await ssvGet(h, signed)).json.status, 'duplicate', 'Google retry of the same transaction never double-rewards');
  assertEquals(store.rewards.size, 1);

  const reused = await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams({ custom_data: session, transaction_id: 'tx-9' })).toString());
  assertEquals((await ssvGet(h, reused)).json.status, 'bad_session', 'ad_session is one-time');

  const old = await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams({ timestamp: String(NOW - 25 * 3600_000), transaction_id: 'tx-old' })).toString());
  assertEquals(await ssvGet(h, old), { status: 200, json: { ok: false, reason: 'stale' } });
  const future = await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams({ timestamp: String(NOW + 6 * 60_000), transaction_id: 'tx-f' })).toString());
  assertEquals((await ssvGet(h, future)).json.reason, 'stale');
  assertEquals((await ssvGet(h, signed.replace('reward_amount=1', 'reward_amount=5'))).status, 403, 'tampered');
  assertEquals((await ssvGet(h, 'a=1')).status, 400, 'unsigned');
  const test = await signDevSsv(SSV_SECRET, new URLSearchParams({ timestamp: String(NOW), transaction_id: 'tx-t' }).toString());
  assertEquals((await ssvGet(h, test)).json, { ok: false, reason: 'missing_fields' }, 'console test callback acknowledged');
  assertEquals((await h(new Request('http://x/admob-ssv', { method: 'POST' }))).status, 405);
  assertEquals(store.rewards.size, 1);
});

Deno.test('admob-ssv: a Google ECDSA callback is NOT accepted by the dev adapter (and vice-versa)', async () => {
  const { deps } = setup();
  const { pair } = await googleKeyPair();
  const google = await googleCallback(pair.privateKey, 7, ssvParams());
  assertEquals((await ssvGet(createAdMobSsvHandler(deps), google)).status, 403);
  const real = new AdMobSsvAdapter({ fetch: () => Promise.resolve(Response.json({ keys: [] })) });
  assertFalse(await real.verifySsv(await signDevSsv(SSV_SECRET, new URLSearchParams(ssvParams()).toString())), 'dev HMAC never passes the real verifier');
});

Deno.test('referral-claim: signed-in + attested only; device key and IP bucket passed; result relayed', async () => {
  let s = setup();
  const r = await post(createReferralClaimHandler(s.deps), { code: 'abcdefgh' });
  assertEquals(r, { status: 200, json: { status: 'pending', reason: null } });
  assertEquals(s.store.claims[0]!.code, 'ABCDEFGH');
  assertEquals(s.store.claims[0]!.deviceKey.length, 64);
  assertEquals(s.store.claims[0]!.ip.length, 16, 'hashed IP bucket, never the raw IP');
  s.store.claimResult = { status: 'rejected', reason: 'self_referral' };
  assertEquals((await post(createReferralClaimHandler(s.deps), { code: 'ABCDEFGH' })).json, { status: 'rejected', reason: 'self_referral' });
  assertEquals((await post(createReferralClaimHandler(s.deps), { code: 'ABCDEFGH' }, 'degraded')).json.error.code, 'DEVICE_NOT_ATTESTED');
  assertEquals((await post(createReferralClaimHandler(s.deps), { code: 'bad' })).status, 400);
  s = setup({ user: { id: UID, isAnonymous: true } });
  assertEquals((await post(createReferralClaimHandler(s.deps), { code: 'ABCDEFGH' })).json.error.code, 'AUTH_REQUIRED');
  s = setup({ rateOk: false });
  assertEquals((await post(createReferralClaimHandler(s.deps), { code: 'ABCDEFGH' })).status, 429);
});

Deno.test('pro-device: list, replace ok / swap limit / not found', async () => {
  const s = setup();
  const h = createProDeviceHandler(s.deps);
  assertEquals((await post(h, { action: 'list' })).json.devices.length, 1);
  assertEquals((await post(h, { old_device_id: 'aaaaaaaaaaaa' })).status, 200);
  assertEquals((await post(h, { old_device_id: 'bbbbbbbbbbbb' })).json.error.code, 'PRO_DEVICE_SWAP_LIMIT');
  assertEquals((await post(h, { old_device_id: 'dddddddddddd' })).status, 404);
  assertEquals((await post(h, { old_device_id: 'x' })).status, 400);
  assertEquals((await post(h, { old_device_id: 'aaaaaaaaaaaa' }, null)).json.error.code, 'DEVICE_UNKNOWN');
});

Deno.test('account-delete: confirm required; Apple revoke (dev skip) → listings → full storage wipe → auth delete', async () => {
  const s = setup();
  const LID = s.store.listings[0]!;
  const OTHER = '99999999-9999-4999-8999-999999999999';
  for (const k of [
    `temp-scans/${UID}/s1/front.webp`,
    `temp-scans/${UID}/s2/front.webp`,
    `users/${UID}/scans/s1/front.webp`,
    `users/${UID}/scans/s1/detail.webp`,
    `public-listings/${LID}/0.webp`,
    `public-listings/${LID}/1.webp`,
    `users/${OTHER}/scans/x/front.webp`,
    `public-listings/66666666-6666-4666-8666-666666666666/0.webp`,
  ]) s.storage.objects.add(k);
  const h = createAccountDeleteHandler(s.deps);
  assertEquals((await post(h, { confirm: 'delete' })).json.error.code, 'CONFIRM_REQUIRED');
  assertEquals(s.store.deletedUser, null);

  const r = await post(h, { confirm: 'DELETE' });
  assertEquals(r, { status: 200, json: { deleted: true, storage_objects_removed: 6, subscription_notice: null } });
  assertEquals([...s.storage.objects].sort(), [`public-listings/66666666-6666-4666-8666-666666666666/0.webp`, `users/${OTHER}/scans/x/front.webp`], 'only this user’s objects removed');
  assertEquals(s.store.deletedUser, UID);
  assertEquals(s.logs, [`revoke:${UID}`]);

  const pro = setup();
  pro.store.pro = true;
  assertEquals((await post(createAccountDeleteHandler(pro.deps), { confirm: 'DELETE' })).json.subscription_notice, SUBSCRIPTION_NOTICE);
  assertEquals((await post(createAccountDeleteHandler(setup({ user: null }).deps), { confirm: 'DELETE' })).status, 401);
});
