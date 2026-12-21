/**
 * End-to-end mock tests for the scan flow (spec §11 Phase 3 gate): the REAL handlers + dev provider
 * factory (MockVisionAdapter, MockCompsAdapter, real Stage B), an in-memory ScanStore with the same
 * quota/finalize semantics as the Postgres RPCs, and in-memory storage. Covers cache hit, repeat
 * photo, low-confidence escalation, stock-photo ceiling, photos_match_same_item=false, guardrail
 * rejection, automatic refund on Stage A failure, and zero outbound network.
 */
import { assert, assertEquals, assertExists } from '@std/assert';

import { sha256Hex } from '../crypto.ts';
import { loadServerEnv } from '../env.ts';
import type { AuthLookup } from '../fn.ts';
import type { MockCompsAdapter, MockVisionAdapter } from '../providers/dev/mockVision.ts';
import { createServerProviders } from '../providers/index.ts';
import type { Comp, SignedUpload, StorageAdapter } from '../providers/types.ts';
import type { CacheRow } from './comps.ts';
import { createScanIdentifyHandler, createScanSaveHandler, createScanValuateHandler, dhashToSigned, type ScanDeps } from './handlers.ts';
import { type FinalizeInput, QuotaExhaustedError, type QuotaPick, type ScanRow, type ScanStore } from './store.ts';

const UID = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-12-18T12:00:00Z');
const PHOTO = new Uint8Array([82, 73, 70, 70, 9, 9, 9, 9]);

// Zero network: every fetch fails the test.
const outbound: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request) => {
  outbound.push(input instanceof Request ? input.url : String(input));
  return Promise.reject(new Error('network disabled in scan e2e tests'));
}) as typeof fetch;
addEventListener('unload', () => (globalThis.fetch = realFetch));

class MemoryStorage implements StorageAdapter {
  readonly name = 'MemoryStorage';
  readonly isMock = true;
  objects = new Map<string, Uint8Array>();
  createSignedUpload(): Promise<SignedUpload> {
    throw new Error('unused');
  }
  signedGetUrl(key: string) {
    return Promise.resolve(`mem://${key}`);
  }
  getObject(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  copy(from: string, to: string) {
    this.objects.set(to, this.objects.get(from)!);
    return Promise.resolve();
  }
  deletePrefix(prefix: string) {
    let n = 0;
    for (const k of [...this.objects.keys()]) if (k.startsWith(prefix) && this.objects.delete(k)) n++;
    return Promise.resolve(n);
  }
  publicUrl(key: string) {
    return `mem://${key}`;
  }
}

/** In-memory twin of the Phase 3 RPCs (simplified quota: a list of sources consumed in order). */
class MemoryStore implements ScanStore {
  scans = new Map<string, ScanRow & { dhash: string; created: number }>();
  hashes = new Map<string, Record<string, string>>();
  cache = new Map<string, CacheRow>();
  tagit: Comp[] = [];
  /** Remaining quota sources, consumed front-first on finalize. */
  quota: QuotaPick[] = [{ source: 'lifetime_free', tier: 'lite' }];
  consumed: QuotaPick[] = [];
  finalizeCalls = 0;

  quotaPick(_u: string, _d: string | null, consume: boolean): Promise<QuotaPick | null> {
    const q = this.quota[0] ?? null;
    if (consume && q) this.consumed.push(this.quota.shift()!);
    return Promise.resolve(q);
  }
  marketRegion() {
    return Promise.resolve('IL' as const);
  }
  proDevices = new Set<string>();
  restFallbacks: string[] = [];
  proDeviceTouch(_u: string, d: string) {
    if (this.proDevices.has(d) || this.proDevices.size < 2) {
      this.proDevices.add(d);
      return Promise.resolve({ status: 'ok' as const, devices: null });
    }
    return Promise.resolve({ status: 'limit' as const, devices: [...this.proDevices].map((k) => ({ device_id: k.slice(0, 12), platform: 'ios' as const, first_seen: '', last_seen: '' })) });
  }
  applyRestFallback(u: string) {
    this.restFallbacks.push(u);
    this.quota.unshift({ source: 'pro', tier: 'full' });
    return Promise.resolve();
  }
  findRepeat(userId: string, dhash: string) {
    for (const s of this.scans.values()) {
      const dist = (BigInt.asUintN(64, BigInt(s.dhash) ^ BigInt(dhash))).toString(2).replace(/0/g, '').length;
      if (s.user_id === userId && s.stage_a && ['awaiting_answers', 'complete'].includes(s.status) && dist <= 4) return Promise.resolve(s.id);
    }
    return Promise.resolve(null);
  }
  insertScan(r: Parameters<ScanStore['insertScan']>[0]) {
    if (this.scans.has(r.id)) return Promise.resolve(false);
    this.scans.set(r.id, {
      id: r.id,
      user_id: r.userId,
      device_key: r.deviceKey,
      status: 'identifying',
      scan_tier: r.tier,
      photo_paths: r.photoPaths,
      context: r.context,
      stage_a: null,
      comps: null,
      valuation: null,
      counted: false,
      quota_source: null,
      region: r.region,
      currency: r.currency,
      in_vault: false,
      dhash: r.dhashSigned,
      created: NOW,
    });
    return Promise.resolve(true);
  }
  updateScan(id: string, p: Parameters<ScanStore['updateScan']>[1]) {
    const s = this.scans.get(id)!;
    if (p.status) s.status = p.status;
    if (p.stage_a) s.stage_a = p.stage_a;
    if (p.comps) s.comps = p.comps;
    if (p.photo_paths) s.photo_paths = p.photo_paths;
    if (p.in_vault !== undefined) s.in_vault = p.in_vault;
    return Promise.resolve();
  }
  getScan(id: string, userId: string) {
    const s = this.scans.get(id);
    return Promise.resolve(s && s.user_id === userId ? structuredClone(s) : null);
  }
  uploadHashes(_u: string, scanId: string) {
    return Promise.resolve(this.hashes.get(scanId) ?? {});
  }
  consumeCaptureToken() {
    return Promise.resolve(true);
  }
  fxIlsPerUsd() {
    return Promise.resolve(3.39);
  }
  finalize(i: FinalizeInput) {
    this.finalizeCalls++;
    const s = this.scans.get(i.scanId)!;
    if (!['awaiting_answers', 'complete'].includes(s.status)) throw new Error('scan_not_ready');
    let charged = false;
    if (!s.counted && i.tester) {
      Object.assign(s, { quota_source: 'tester', scan_tier: 'full' });
    } else if (!s.counted) {
      const q = this.quota.shift();
      if (!q) throw new QuotaExhaustedError();
      this.consumed.push(q);
      Object.assign(s, { quota_source: q.source, scan_tier: q.tier });
      charged = true;
    }
    Object.assign(s, { status: 'complete', counted: true, valuation: i.valuation });
    return Promise.resolve({ source: s.quota_source!, tier: s.scan_tier, charged });
  }
  lookup(q: { key: string }) {
    return Promise.resolve(this.cache.get(q.key) ?? null);
  }
  upsert(r: { key: string; comps: Comp[]; ttlDays: number }) {
    this.cache.set(r.key, {
      normalizedKey: r.key,
      compsJson: r.comps,
      createdAt: new Date(NOW).toISOString(),
      expiresAt: new Date(NOW + r.ttlDays * 86_400_000).toISOString(),
      match: 'exact',
    });
    return Promise.resolve();
  }
  tagitSold() {
    return Promise.resolve(this.tagit);
  }
}

function setup(envOver: Record<string, string> = {}, opts: { stagingTester?: boolean; rateLimited?: boolean } = {}) {
  const env = loadServerEnv((k) =>
    ({
      APP_ENV: 'dev',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      DEVICE_KEY_PEPPER: 'pepper',
      DEV_MOCK_LATENCY_MS: '0',
      ...envOver,
    })[k]
  );
  const providers = createServerProviders(env);
  const storage = new MemoryStorage();
  providers.storage = storage;
  const store = new MemoryStore();
  const pending: Promise<unknown>[] = [];
  const deps: ScanDeps = {
    // Tester pass is staging-only: present the same (mock) providers under APP_ENV=staging with a tester list.
    resolve: () =>
      opts.stagingTester
        ? { env: { ...env, appEnv: 'staging' as const, get: (k: string) => (k === 'STAGING_TESTER_EMAILS' ? 'u@test.local' : env.get(k)) }, providers }
        : { env, providers },
    auth: (() => Promise.resolve({ id: UID, isAnonymous: false, email: 'u@test.local' })) as AuthLookup,
    store,
    rateLimit: () => Promise.resolve(!opts.rateLimited),
    attestKeys: { get: () => Promise.resolve(null), record: () => Promise.resolve(true) },
    fallbackVision: () => null,
    background: (p) => pending.push(p),
    now: () => NOW,
    sleep: () => Promise.resolve(),
  };
  return {
    providers,
    store,
    storage,
    vision: providers.vision as MockVisionAdapter,
    comps: providers.comps as MockCompsAdapter,
    identify: createScanIdentifyHandler(deps),
    valuate: createScanValuateHandler(deps),
    save: createScanSaveHandler(deps),
    settle: async () => {
      while (pending.length) await pending.shift();
    },
  };
}

let scanSeq = 0;
const newScanId = () => `33333333-3333-4333-8333-${String(++scanSeq).padStart(12, '0')}`;

async function upload(t: ReturnType<typeof setup>, scanId: string, slots: string[]) {
  const hashes: Record<string, string> = {};
  for (const s of slots) {
    t.storage.objects.set(`temp-scans/${UID}/${scanId}/${s}.webp`, PHOTO);
    hashes[s] = await sha256Hex(PHOTO);
  }
  t.store.hashes.set(scanId, hashes);
}

const req = (fn: string, body: unknown, scenario?: string) =>
  new Request(`http://localhost/functions/v1/${fn}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer jwt',
      'x-tagit-platform': 'android',
      'x-tagit-device': 'stable-device-0001',
      ...(scenario ? { 'x-tagit-dev-scenario': scenario } : {}),
    },
    body: JSON.stringify(body),
  });

// deno-lint-ignore no-explicit-any
type J = any;
async function identify(t: ReturnType<typeof setup>, opts: { scenario?: string; dhash?: string; slots?: string[]; ocr?: string | null; clientPro?: boolean } = {}) {
  const scanId = newScanId();
  const slots = opts.slots ?? ['front'];
  await upload(t, scanId, slots);
  const res = await t.identify(
    req('scan-identify', {
      scan_id: scanId,
      slots,
      dhash: opts.dhash ?? '0000000000000001', // bucket 1 → PS5 Slim
      provenance: { source: 'camera', capture_token: 'cap-1', date_time_original: null, has_make_model_focal: true, seconds_since_capture: 20, matches_screen_resolution: false },
      ocr_text: opts.ocr ?? null,
      barcode_gtin: null,
      locale: 'en',
      ...(opts.clientPro ? { client_pro: true } : {}),
    }, opts.scenario),
  );
  return { scanId, status: res.status, body: (await res.json()) as J };
}

const valuate = async (t: ReturnType<typeof setup>, scanId: string, answers: string[], scenario?: string) => {
  const res = await t.valuate(req('scan-valuate', { scan_id: scanId, answers }, scenario));
  return { status: res.status, body: (await res.json()) as J };
};

Deno.test('happy path: PS5 label auto-selects Disc Edition, valued with real Stage B, charged once', async () => {
  const t = setup();
  const id = await identify(t, { slots: ['front', 'label'], ocr: 'MODEL CFI-2016A 1TB' });
  assertEquals(id.status, 200);
  assertEquals([id.body.status, id.body.cached, id.body.item.brand], ['awaiting_answers', false, 'Sony']);
  assertEquals(id.body.questions.fromLabel, true, '● FROM LABEL');
  assertEquals(id.body.questions.preselected[0], 'disc');
  assertEquals(id.body.quota, { source: 'lifetime_free', tier: 'lite' });
  assertEquals(t.store.consumed.length, 0, 'identify never deducts');
  await t.settle();
  assertExists(t.store.scans.get(id.scanId)!.comps, 'comps prefetched in background');

  const q = id.body.questions.questions;
  const v = await valuate(t, id.scanId, ['disc', q[1].options[0].id, q[2].options[0].id]);
  assertEquals(v.status, 200);
  assertEquals(v.body.valuation.status, 'ok');
  assert(v.body.valuation.quickSale < v.body.valuation.fairPrice && v.body.valuation.fairPrice < v.body.valuation.topDollar);
  assertEquals(v.body.valuation.currency, 'ILS');
  assertEquals(v.body.quota, { source: 'lifetime_free', tier: 'lite', charged: true });
  assert(v.body.listingCopy.yad2_title_he.length > 3);
  assert(v.body.comps.length > 0 && v.body.comps.every((c: J) => c.kind !== 'new_retail'));

  const again = await valuate(t, id.scanId, ['disc', q[1].options[0].id, q[2].options[0].id]);
  assertEquals(again.body.quota.charged, false, 're-valuation is never charged twice');
  assertEquals(t.store.consumed.length, 1);
  assertEquals(outbound, []);
});

Deno.test('cache hit: second scan of the same item skips the comps vendors (L1 item_cache)', async () => {
  const t = setup();
  t.store.quota.push({ source: 'monthly_free', tier: 'lite' });
  const a = await identify(t, { dhash: '0000000000000001' });
  await t.settle();
  assertEquals(t.comps.calls, 1, 'first scan → vendors');
  const b = await identify(t, { dhash: 'ff00000000000006' }); // different photo, bucket 1 again → PS5
  await t.settle();
  assertEquals(b.body.cached, false, 'not a repeat photo');
  assertEquals(t.comps.calls, 1, 'second scan served from item_cache');
  assertEquals(t.store.scans.get(b.scanId)!.comps!.cache, 'hit');
  assert(a.scanId !== b.scanId);
});

Deno.test('repeat photo (dHash ≤ 4 bits, 30 days) → cached scan, no quota, no vision call', async () => {
  const t = setup();
  const first = await identify(t, { dhash: '0000000000000001' });
  const calls = t.vision.calls.length;
  const again = await identify(t, { dhash: '0000000000000003' });
  assertEquals([again.body.cached, again.body.scanId, again.body.quota.source], [true, first.scanId, 'cached']);
  assertEquals(t.vision.calls.length, calls, 'no new Stage A call');
  assertEquals(dhashToSigned('ffffffffffffffff'), '-1');
});

Deno.test('low confidence → escalation model with all photos; "Which model is it?" confirmation', async () => {
  const t = setup();
  const r = await identify(t, { scenario: 'low_confidence', slots: ['front', 'detail', 'label'] });
  assertEquals(t.vision.calls.map((c) => c.tier), ['fast', 'escalation']);
  assertEquals(t.vision.calls.map((c) => c.inline), [true, true], 'photos are sent inline (base64), not as Storage URLs');
  assertEquals(r.body.item.idConfidence, 0.74);
  assertEquals(r.body.item.needsModelConfirmation, true);
  assertEquals(r.body.item.needsLabelPhoto, true);
  await t.settle();
  const q = r.body.questions.questions;
  const confirm = r.body.item.alternates[0].label;
  const v = await t.valuate(req('scan-valuate', { scan_id: r.scanId, answers: q.map((x: J) => x.options[0].id), confirm_label: confirm }, 'low_confidence'));
  assertEquals(v.status, 200);
  assertEquals(((await v.json()) as J).quota.charged, true);
});

Deno.test('is_screen_or_stock_photo: condition capped at good, no badge, even when the user claims flawless', async () => {
  const t = setup();
  const r = await identify(t, { scenario: 'stock_photo' });
  assertEquals(r.body.flags.stockPhoto, true);
  await t.settle();
  const q = r.body.questions.questions;
  // Pick the best-condition option in every slot.
  const best = q.map((x: J) => [...x.options].sort((m: J, n: J) => (n.multiplier ?? 1) - (m.multiplier ?? 1))[0].id);
  const v = await valuate(t, r.scanId, best, 'stock_photo');
  assertEquals(v.status, 200);
  assert(['good', 'fair', 'poor'].includes(v.body.valuation.effectiveCondition), `ceiling applied: ${v.body.valuation.effectiveCondition}`);
  assertEquals(v.body.badge.eligible, false);
  assert(v.body.badge.failed.includes('screen_or_stock_photo'));
});

Deno.test('photos_match_same_item=false → label ignored, Photo 1 pricing, Market blocked, vault keeps Photo 1', async () => {
  const t = setup();
  const r = await identify(t, { scenario: 'photos_mismatch', slots: ['front', 'detail', 'label'], ocr: 'CFI-2016A' });
  assertEquals(r.body.flags.photosMismatch, true);
  assertEquals(r.body.questions.fromLabel, false, 'label OCR not trusted when photos differ');
  await t.settle();
  const q = r.body.questions.questions;
  const v = await valuate(t, r.scanId, q.map((x: J) => x.options[0].id), 'photos_mismatch');
  assertEquals(v.status, 200);
  assertEquals(v.body.marketBlocked, true);
  assert(v.body.badge.failed.includes('photos_mismatch'));
  const saved = await t.save(req('scan-save', { scan_id: r.scanId }));
  const s = (await saved.json()) as J;
  assertEquals(s.photoKeys, [`users/${UID}/scans/${r.scanId}/front.webp`]);
  assertEquals(t.store.scans.get(r.scanId)!.in_vault, true);
});

Deno.test('label_matches_visual_model=no → confidence × 0.8, no FROM LABEL', async () => {
  const t = setup();
  const base = await identify(t, { slots: ['front', 'label'], ocr: 'CFI-2016A', dhash: '0000000000000001' });
  await t.settle();
  const q0 = base.body.questions.questions;
  const ok = await valuate(t, base.scanId, q0.map((x: J) => x.options[0].id));
  t.store.quota.push({ source: 'monthly_free', tier: 'lite' });
  const r = await identify(t, { scenario: 'label_mismatch', slots: ['front', 'label'], ocr: 'CFI-2016A', dhash: 'f0f0f0f0f0f0f0f6' });
  assertEquals([r.body.flags.labelMismatch, r.body.questions.fromLabel], [true, false]);
  await t.settle();
  const q = r.body.questions.questions;
  const v = await valuate(t, r.scanId, q.map((x: J) => x.options[0].id), 'label_mismatch');
  assert(v.body.valuation.confidence <= Math.round(ok.body.valuation.confidence * 0.8) + 1);
});

Deno.test('prohibited item → rejected before any comps call ($0), photos wiped, never charged', async () => {
  const t = setup();
  const r = await identify(t, { scenario: 'prohibited_item' });
  assertEquals([r.status, r.body.status, r.body.rejectReason], [200, 'rejected', 'unsafe']);
  await t.settle();
  assertEquals(t.comps.calls, 0, 'no paid comps');
  assertEquals([...t.storage.objects.keys()].filter((k) => k.includes(r.scanId)), [], 'temp photos deleted');
  const v = await valuate(t, r.scanId, ['a', 'b', 'c']);
  assertEquals([v.status, v.body.error.code], [409, 'SCAN_REJECTED']);
  assertEquals(t.store.consumed.length, 0);
});

Deno.test('Stage A failure → 502, scan failed, quota untouched (automatic refund)', async () => {
  const t = setup();
  const r = await identify(t, { scenario: 'stage_a_failure' });
  assertEquals([r.status, r.body.error.code], [502, 'STAGE_A_FAILED']);
  assertEquals(t.store.scans.get(r.scanId)!.status, 'failed');
  const v = await valuate(t, r.scanId, ['a', 'b', 'c']);
  assertEquals([v.status, v.body.error.code], [409, 'SCAN_NOT_READY']);
  assertEquals([t.store.finalizeCalls, t.store.consumed.length, t.store.quota.length], [0, 0, 1], 'credit still available');
  const next = await identify(t, { dhash: '0000000000000002' });
  assertEquals(next.body.quota.source, 'lifetime_free', 'the same credit serves the next scan');
});

Deno.test('quota exhausted → 402 at identify, before any vision spend', async () => {
  const t = setup();
  t.store.quota = [];
  const r = await identify(t);
  assertEquals([r.status, r.body.error.code], [402, 'QUOTA_EXHAUSTED']);
  assertEquals(t.vision.calls.length, 0);
});

Deno.test('Pro on a 3rd device → 409 PRO_DEVICE_LIMIT with the 2 active devices, before any vision spend', async () => {
  const t = setup();
  t.store.quota = [{ source: 'pro', tier: 'full' }];
  t.store.proDevices = new Set(['aaaaaaaaaaaa-device-1', 'bbbbbbbbbbbb-device-2']);
  const r = await identify(t);
  assertEquals([r.status, r.body.error.code, r.body.devices.length], [409, 'PRO_DEVICE_LIMIT', 2]);
  assertEquals(t.vision.calls.length, 0);
  t.store.proDevices = new Set(['aaaaaaaaaaaa-device-1']);
  assertEquals((await identify(t)).status, 200, '2nd device registers fine');
});

Deno.test('webhook lag: client_pro triggers one REST v2 lookup; active → scanned as Pro', async () => {
  const t = setup();
  t.store.quota = [];
  let lookups = 0;
  t.providers.billing = { ...t.providers.billing, fetchActiveEntitlement: () => (lookups++, Promise.resolve({ active: true, expiresAt: '2027-12-19T00:00:00Z' })) };
  const r = await identify(t, { clientPro: true });
  assertEquals([r.status, r.body.quota.source, lookups, t.store.restFallbacks.length], [200, 'pro', 1, 1]);
  const t2 = setup();
  t2.store.quota = [];
  t2.providers.billing = { ...t2.providers.billing, fetchActiveEntitlement: () => Promise.resolve({ active: false, expiresAt: null }) };
  assertEquals((await identify(t2, { clientPro: true })).status, 402, 'store says not Pro → still exhausted');
  const t3 = setup();
  t3.store.quota = [];
  assertEquals((await identify(t3)).status, 402);
});

Deno.test('tampered upload (sha256 mismatch) → PHOTO_MISSING, never sent to vision', async () => {
  const t = setup();
  const scanId = newScanId();
  await upload(t, scanId, ['front']);
  t.storage.objects.set(`temp-scans/${UID}/${scanId}/front.webp`, new Uint8Array([1, 2, 3]));
  const res = await t.identify(req('scan-identify', { scan_id: scanId, slots: ['front'], dhash: '00000000000000aa', provenance: null, ocr_text: null, barcode_gtin: null, locale: 'he' }));
  assertEquals([res.status, ((await res.json()) as J).error.code], [400, 'PHOTO_MISSING']);
  assertEquals(t.vision.calls.length, 0);
});

Deno.test('validation: bad body / missing answers / foreign scan', async () => {
  const t = setup();
  const bad = await t.identify(req('scan-identify', { scan_id: 'nope', slots: ['detail'] }));
  assertEquals(bad.status, 400);
  const r = await identify(t);
  await t.settle();
  const v = await valuate(t, r.scanId, ['x', 'y', 'z']);
  assertEquals([v.status, v.body.error.code], [400, 'INCOMPLETE_ANSWERS']);
  const missing = await valuate(t, '44444444-4444-4444-8444-444444444444', ['a', 'b', 'c']);
  assertEquals(missing.status, 404);
  const s = await t.save(req('scan-save', { scan_id: r.scanId }));
  assertEquals(s.status, 409, 'save requires a completed valuation');
});


Deno.test('staging tester pass: no quota, no hourly limit, full tier, never charged; dev ignores the list', async () => {
  const t = setup({}, { stagingTester: true, rateLimited: true });
  t.store.quota = [];
  const id = await identify(t, { slots: ['front', 'label'], ocr: 'MODEL CFI-2016A 1TB' });
  assertEquals(id.status, 200);
  assertEquals(id.body.quota, { source: 'tester', tier: 'full' });
  await t.settle();
  const q = id.body.questions.questions;
  const v = await valuate(t, id.scanId, ['disc', q[1].options[0].id, q[2].options[0].id]);
  assertEquals(v.status, 200);
  assertEquals(v.body.quota, { source: 'tester', tier: 'full', charged: false });
  assertEquals(t.store.consumed.length, 0, 'no quota consumed');

  // Without the staging pass (plain dev env) the same account is still rate-limited as usual.
  const plain = setup({}, { rateLimited: true });
  const r2 = await identify(plain);
  assertEquals([r2.status, r2.body.error.code], [429, 'RATE_LIMITED']);
});

Deno.test('Lens consensus corrects a misread brand: comps re-fetched for it, result relabelled, same questions', async () => {
  const t = setup();
  const original = t.comps.fetchComps.bind(t.comps);
  const queries: string[] = [];
  t.comps.fetchComps = async (q) => {
    queries.push(q.searchQueries.en[0] ?? '');
    const r = await original(q);
    return q.needsVisualSearch ? { ...r, lensTitles: ['Acme PS5 Slim console', 'Acme PS5 Slim | shop', 'acme ps5 slim used', 'Acme PS5 Slim white'] } : r;
  };
  const r = await identify(t, { scenario: 'low_confidence' });
  await t.settle();
  const q = r.body.questions.questions;
  const v = await valuate(t, r.scanId, q.map((x: J) => x.options[0].id), 'low_confidence');
  assertEquals(v.status, 200);
  assert(queries.includes('Acme PS5'), `re-queried with the Lens name: ${queries.join(' / ')}`);
  assert(JSON.stringify(v.body).includes('Acme'), 'result shows the corrected name');
  const row = await t.store.getScan(r.scanId, UID);
  assertEquals(row!.stage_a!.canonical_key, 'gaming|acme|ps5|');
  assertEquals(row!.comps!.key, 'gaming|acme|ps5|');
});

Deno.test('"Not right?" name → comps searched with the typed name, not the misread search words', async () => {
  const t = setup();
  const queries: string[] = [];
  const original = t.comps.fetchComps.bind(t.comps);
  t.comps.fetchComps = (q) => (queries.push(q.searchQueries.en[0] ?? ''), original(q));
  const r = await identify(t, { scenario: 'low_confidence' });
  await t.settle();
  const q = r.body.questions.questions;
  const v = await t.valuate(req('scan-valuate', { scan_id: r.scanId, answers: q.map((x: J) => x.options[0].id), confirm_label: 'Sony PlayStation 5 Pro' }, 'low_confidence'));
  assertEquals(v.status, 200);
  assertEquals(queries.at(-1), 'Sony PlayStation 5 Pro');
  const body = (await v.json()) as J;
  assertEquals(body.item.title.en, 'Sony PlayStation 5 Pro', 'result shows the typed name');
  assertEquals((await t.store.getScan(r.scanId, UID))!.stage_a!.model, 'PlayStation 5 Pro', 'saved for My Stuff');
  const row = await t.store.getScan(r.scanId, UID);
  assertEquals(row!.comps!.key, 'gaming|sony|playstation 5 pro|');
});
