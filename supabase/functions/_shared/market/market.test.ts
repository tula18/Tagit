/**
 * Market handler tests: the REAL handlers + dev providers, an in-memory MarketStore and storage.
 * Covers the publish gate, caps, Guideline 1.2 reject/queue, cross-account stolen photos, broker
 * review, photo promotion + rollback, grid snapping, renew, weighted report plumbing, feed/detail/mine
 * and chat push.
 */
import { assert, assertEquals } from '@std/assert';

import { sha256Hex } from '../crypto.ts';
import { loadServerEnv } from '../env.ts';
import type { AuthUser } from '../fn.ts';
import { createServerProviders } from '../providers/index.ts';
import type { SignedUpload, StorageAdapter } from '../providers/types.ts';
import {
  createChatNotifyHandler,
  createListingPublishHandler,
  createListingRenewHandler,
  createListingReportHandler,
  createMarketFeedHandler,
  type MarketDeps,
} from './handlers.ts';
import { type CreateListingInput, type FeedRow, type ListingRow, type MarketScan, MarketRpcError, type MarketStore, pointFrom, type PublishGate } from './store.ts';

const UID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SCAN = '33333333-3333-4333-8333-333333333333';
const LID = '44444444-4444-4444-8444-444444444444';

class MemoryStorage implements StorageAdapter {
  readonly name = 'MemoryStorage';
  readonly isMock = true;
  objects = new Map<string, Uint8Array>();
  failCopy = false;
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
    if (this.failCopy || !this.objects.has(from)) return Promise.reject(new Error('missing'));
    this.objects.set(to, this.objects.get(from)!);
    return Promise.resolve();
  }
  deletePrefix(prefix: string) {
    let n = 0;
    for (const k of [...this.objects.keys()]) if (k.startsWith(prefix) && this.objects.delete(k)) n++;
    return Promise.resolve(n);
  }
  publicUrl(key: string) {
    return `pub://${key}`;
  }
}

const stageA = (over: Record<string, unknown> = {}) =>
  ({
    brand: 'Sony',
    model: 'WH-1000XM5',
    category: 'audio',
    safety_ok: true,
    is_sellable_item: true,
    is_screen_or_stock_photo: false,
    photos_match_same_item: true,
    ...over,
  }) as unknown as MarketScan['stage_a'];

const listingRow = (over: Partial<ListingRow> = {}): ListingRow => ({
  id: LID,
  user_id: OTHER,
  title: 'AirPods Pro 2',
  description: 'Like new',
  asking_price: 650,
  currency: 'ILS',
  snap_category: 'audio',
  snap_brand: 'Apple',
  snap_model: 'AirPods Pro 2',
  snap_condition: 'like_new',
  snap_p25: 600,
  snap_median: 720,
  snap_p75: 820,
  snap_live_verified: true,
  fair_price_badge: 'fair',
  city: 'Tel Aviv',
  lat: 32.08,
  lng: 34.78,
  photo_paths: [`public-listings/${LID}/0.webp`, `public-listings/${LID}/1.webp`],
  status: 'active',
  moderation_status: 'approved',
  expires_at: new Date(Date.now() + 86400_000).toISOString(),
  created_at: new Date().toISOString(),
  sold_price: null,
  cross_posted_platforms: [],
  ...over,
});

class MemoryMarketStore implements MarketStore {
  gate: PublishGate = {
    pro: false,
    max_active: 5,
    max_daily: 3,
    max_first_week: 3,
    active: 0,
    last_24h: 0,
    total: 1,
    account_age_hours: 500,
    completed_scans: 2,
    device_trust: 'attested',
  };
  scan: MarketScan | null = {
    id: SCAN,
    status: 'complete',
    currency: 'ILS',
    photo_paths: [`users/${UID}/scans/${SCAN}/front.webp`, `users/${UID}/scans/${SCAN}/detail.webp`],
    front_dhash: '-1234',
    stage_a: stageA(),
    valuation: { fairPrice: 1000, badge: { eligible: true, failed: [] } },
  };
  live: string | null = null;
  similar: { owner_id: string; listing_id: string | null; dist: number }[] = [];
  broker = 0;
  created: CreateListingInput[] = [];
  createError: string | null = null;
  strikes = 0;
  renewError: string | null = null;
  reports: Parameters<MarketStore['report']>[0][] = [];
  reportError: string | null = null;
  feedRows: FeedRow[] = [];
  feedArgs: Parameters<MarketStore['feed']>[0][] = [];
  rows = new Map<string, ListingRow>([[LID, listingRow()]]);
  blocked = false;
  tokens: string[] = ['ExponentPushToken[abc]'];
  thread: Awaited<ReturnType<MarketStore['threadForNotify']>> = {
    thread_id: 't1',
    sender_id: UID,
    recipient_id: OTHER,
    listing_title: 'AirPods Pro 2',
    body: 'Still available?',
    blocked: false,
  };

  publishGate() {
    return Promise.resolve(this.gate);
  }
  getScan(id: string, userId: string) {
    return Promise.resolve(this.scan && this.scan.id === id && userId === UID ? this.scan : null);
  }
  liveListingForScan() {
    return Promise.resolve(this.live);
  }
  similarPhotos() {
    return Promise.resolve(this.similar);
  }
  brokerScore() {
    return Promise.resolve(this.broker);
  }
  createListing(i: CreateListingInput) {
    if (this.createError) return Promise.reject(new MarketRpcError(this.createError));
    this.created.push(i);
    return Promise.resolve(i.price <= 850 ? ('great_deal' as const) : ('fair' as const));
  }
  addAbuseStrike() {
    this.strikes++;
    return Promise.resolve();
  }
  renew() {
    if (this.renewError) return Promise.reject(new MarketRpcError(this.renewError));
    return Promise.resolve('2027-01-18T00:00:00Z');
  }
  report(i: Parameters<MarketStore['report']>[0]) {
    if (this.reportError) return Promise.reject(new MarketRpcError(this.reportError));
    this.reports.push(i);
    return Promise.resolve({ weight: 1, hidden: false });
  }
  feed(i: Parameters<MarketStore['feed']>[0]) {
    this.feedArgs.push(i);
    return Promise.resolve(this.feedRows);
  }
  listing(id: string) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  myListings(userId: string) {
    return Promise.resolve([...this.rows.values()].filter((r) => r.user_id === userId));
  }
  blockedBetween() {
    return Promise.resolve(this.blocked);
  }
  pushTokens() {
    return Promise.resolve(this.tokens);
  }
  threadForNotify() {
    return Promise.resolve(this.thread);
  }
}

function setup(opts: { user?: AuthUser | null; env?: Record<string, string>; rateOk?: boolean } = {}) {
  const env = loadServerEnv((k) =>
    ({ APP_ENV: 'dev', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SERVICE_ROLE_KEY: 'k', DEVICE_KEY_PEPPER: 'pepper', ...opts.env })[k]
  );
  const providers = createServerProviders(env);
  const storage = new MemoryStorage();
  providers.storage = storage;
  for (const k of ['front', 'detail']) storage.objects.set(`users/${UID}/scans/${SCAN}/${k}.webp`, new Uint8Array([1]));
  const pushed: { tokens: string[]; message: unknown }[] = [];
  providers.push = { name: 'MemPush', isMock: true, send: (tokens, message) => (pushed.push({ tokens, message }), Promise.resolve()) };
  const events: string[] = [];
  providers.telemetry = { name: 'MemTel', isMock: true, event: (n) => void events.push(n), error: () => {} };
  const store = new MemoryMarketStore();
  const user = opts.user === undefined ? { id: UID, isAnonymous: false, email: 'me@test.local' } : opts.user;
  const deps: MarketDeps = {
    resolve: () => ({ env, providers }),
    auth: () => Promise.resolve(user),
    store,
    rateLimit: () => Promise.resolve(opts.rateOk ?? true),
    attestKeys: { get: () => Promise.resolve(null), record: () => Promise.resolve(true) },
    newId: () => LID,
  };
  return { deps, store, storage, pushed, events };
}

async function post(handler: (r: Request) => Promise<Response>, body: unknown, tier: 'strong' | 'degraded' | null = 'strong') {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': '79.177.10.20, 10.0.0.1' };
  if (tier) {
    headers['x-tagit-platform'] = 'android';
    headers['x-tagit-device'] = 'stable-device-0001';
    headers['x-tagit-assertion'] = `mock-assert:${tier}:${await sha256Hex(raw)}`;
  }
  const res = await handler(new Request('http://x/fn', { method: 'POST', headers, body: raw }));
  return { status: res.status, json: await res.json() };
}

const publishBody = (over: Record<string, unknown> = {}) => ({
  scan_id: SCAN,
  title: 'Sony WH-1000XM5',
  description: 'Barely used, original box',
  asking_price: 800,
  lat: 32.08531,
  lng: 34.78177,
  city: 'Tel Aviv',
  ...over,
});

Deno.test('publish: approved, photos promoted, location snapped to the 500 m grid', async () => {
  const { deps, store, storage, events } = setup();
  const r = await post(createListingPublishHandler(deps), publishBody());
  assertEquals(r.status, 200);
  assertEquals(r.json, { listingId: LID, moderation: 'approved', badge: 'great_deal', city: 'Tel Aviv' });
  const c = store.created[0]!;
  assertEquals(c.photoPaths, [`public-listings/${LID}/0.webp`, `public-listings/${LID}/1.webp`]);
  assert(storage.objects.has(`public-listings/${LID}/1.webp`));
  assert(c.lat !== 32.08531 && Math.abs(c.lat - 32.08531) < 0.003, 'snapped');
  assertEquals(c.caps, { active: 5, daily: 3, firstWeek: 3 });
  assert(events.includes('listing_published'));
});

Deno.test('publish: default id generator (no injected newId) mints a UUID', async () => {
  // Regression: `(deps.newId ?? crypto.randomUUID)()` called randomUUID unbound → "Illegal invocation" 500 in the real runtime.
  const { deps, store } = setup();
  delete deps.newId;
  const r = await post(createListingPublishHandler(deps), publishBody());
  assertEquals(r.status, 200);
  assert(/^[0-9a-f-]{36}$/.test(r.json.listingId), 'uuid');
  assertEquals(store.created[0]!.id, r.json.listingId);
});

Deno.test('publish: mismatched extra photos are dropped (front only)', async () => {
  const { deps, store } = setup();
  store.scan!.stage_a = stageA({ photos_match_same_item: false });
  await post(createListingPublishHandler(deps), publishBody());
  assertEquals(store.created[0]!.photoPaths, [`public-listings/${LID}/0.webp`]);
});

Deno.test('publish: guests and signed-out callers are refused', async () => {
  assertEquals((await post(createListingPublishHandler(setup({ user: { id: UID, isAnonymous: true } }).deps), publishBody())).json.error.code, 'AUTH_REQUIRED');
  assertEquals((await post(createListingPublishHandler(setup({ user: null }).deps), publishBody())).status, 401);
  assertEquals((await post(createListingPublishHandler(setup().deps), { ...publishBody(), title: 'x' })).status, 400);
});

Deno.test('publish: first-publish gate (age, scan, attested device) + reviewer allowlist', async () => {
  const s = setup();
  s.store.gate = { ...s.store.gate, total: 0, account_age_hours: 3 };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'GATE_ACCOUNT_AGE');
  s.store.gate = { ...s.store.gate, account_age_hours: 30, completed_scans: 0 };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'GATE_NEEDS_SCAN');
  s.store.gate = { ...s.store.gate, completed_scans: 1 };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody(), 'degraded')).json.error.code, 'GATE_DEVICE');
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).status, 200);

  const rev = setup({ env: { APP_REVIEW_ALLOWLIST_EMAILS: 'me@test.local' } });
  rev.store.gate = { ...rev.store.gate, total: 0, account_age_hours: 1, device_trust: null };
  assertEquals((await post(createListingPublishHandler(rev.deps), publishBody(), null)).status, 200);
});

Deno.test('publish: caps (precheck and DB race) → 429', async () => {
  const s = setup();
  s.store.gate = { ...s.store.gate, active: 5 };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error, { code: 'CAP_ACTIVE', message: '5' });
  s.store.gate = { ...s.store.gate, active: 0, last_24h: 3 };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'CAP_DAILY');
  s.store.gate = { ...s.store.gate, last_24h: 0 };
  s.store.createError = 'cap_first_week';
  const r = await post(createListingPublishHandler(s.deps), publishBody());
  assertEquals([r.status, r.json.error.code], [429, 'CAP_FIRST_WEEK']);
  assertEquals(s.storage.objects.has(`public-listings/${LID}/0.webp`), false, 'promoted photos rolled back');
  s.store.createError = 'scan_not_ready';
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'SCAN_NOT_READY');
});

Deno.test('publish: scan state checks', async () => {
  const s = setup();
  s.store.live = 'x';
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'ALREADY_LISTED');
  s.store.live = null;
  s.store.scan!.valuation = { ...s.store.scan!.valuation, marketBlocked: true };
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'LISTING_REJECTED');
  s.store.scan!.status = 'awaiting_answers';
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'SCAN_NOT_READY');
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody({ scan_id: LID }))).status, 404);
});

Deno.test('publish: Guideline 1.2 — HE niqqud/finals reject, counterfeit cues queue', async () => {
  const s = setup();
  const r = await post(createListingPublishHandler(s.deps), publishBody({ description: 'מוכר אֶקְדָּח במצב מצוין' }));
  assertEquals([r.status, r.json.error.code], [422, 'LISTING_REJECTED']);
  assertEquals(s.store.created.length, 0);
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody({ title: 'T a s e r 2000' }))).status, 422);
  const q = await post(createListingPublishHandler(s.deps), publishBody({ description: 'רפליקה 1:1 ללא חשבונית' }));
  assertEquals(q.json.moderation, 'pending');
});

Deno.test('publish: cross-account photo matches → review, ≥3 sellers → reject + abuse strike', async () => {
  const s = setup();
  s.store.similar = [{ owner_id: UID, listing_id: null, dist: 0 }, { owner_id: OTHER, listing_id: LID, dist: 4 }];
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.moderation, 'pending');
  s.store.similar = ['a', 'b', 'c'].map((o) => ({ owner_id: o, listing_id: null, dist: 2 }));
  const r = await post(createListingPublishHandler(s.deps), publishBody());
  assertEquals(r.json.error.code, 'LISTING_REJECTED');
  assertEquals(s.store.strikes, 1);
});

Deno.test('publish: broker score ≥ 60 → soft review; photo promotion failure → retake', async () => {
  const s = setup();
  s.store.broker = 60;
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.moderation, 'pending');
  s.store.broker = 0;
  s.storage.failCopy = true;
  assertEquals((await post(createListingPublishHandler(s.deps), publishBody())).json.error.code, 'RETAKE_REQUIRED');
});

Deno.test('renew: ok + error mapping', async () => {
  const s = setup();
  const h = createListingRenewHandler(s.deps);
  assertEquals((await post(h, { listing_id: LID })).json, { listingId: LID, expiresAt: '2027-01-18T00:00:00Z' });
  assertEquals((await post(h, { listing_id: 'nope' })).status, 400);
  for (const [code, status] of [['listing_not_found', 404], ['listing_not_renewable', 409], ['cap_active', 429]] as const) {
    s.store.renewError = code;
    assertEquals((await post(h, { listing_id: LID })).status, status);
  }
  assertEquals((await post(createListingRenewHandler(setup({ user: { id: UID, isAnonymous: true } }).deps), { listing_id: LID })).status, 401);
});

Deno.test('report: device key + hashed IP bucket, weight never echoed, idempotent', async () => {
  const s = setup();
  const h = createListingReportHandler(s.deps);
  assertEquals((await post(h, { listing_id: LID, category: 'scam', note: 'asked for Bit upfront' })).json, { received: true });
  const rep = s.store.reports[0]!;
  assert(/^[0-9a-f]{64}$/.test(rep.deviceKey) || rep.deviceKey.length > 20);
  assert(/^[0-9a-f]{16}$/.test(rep.ipBucket), 'hashed /24 bucket');
  assertEquals(rep.note, 'asked for Bit upfront');
  await post(h, { listing_id: LID, category: 'spam' }, null);
  assertEquals(s.store.reports[1]!.deviceKey, `nodevice:${UID}`);
  s.store.reportError = 'already_reported';
  assertEquals((await post(h, { listing_id: LID, category: 'scam' })).json, { received: true });
  s.store.reportError = 'cannot_report_own';
  assertEquals((await post(h, { listing_id: LID, category: 'scam' })).status, 400);
  s.store.reportError = 'listing_not_found';
  assertEquals((await post(h, { listing_id: LID, category: 'scam' })).status, 404);
  assertEquals((await post(h, { listing_id: LID, category: 'nope' })).status, 400);
  assertEquals((await post(createListingReportHandler(setup({ rateOk: false }).deps), { listing_id: LID, category: 'scam' })).status, 429);
});

Deno.test('feed: radius query, public photo URLs, pagination, rate limit', async () => {
  const s = setup();
  const row = (i: number, fallback = false): FeedRow => ({
    id: `id-${i}`,
    user_id: i === 0 ? UID : OTHER,
    title: `Item ${i}`,
    asking_price: 100 + i,
    currency: 'ILS',
    category: 'audio',
    city: 'Tel Aviv',
    photo_path: `public-listings/id-${i}/0.webp`,
    badge: 'fair',
    live_verified: true,
    created_at: '2026-12-18T10:00:00Z',
    distance_km: 1.234,
    fallback,
  });
  s.store.feedRows = Array.from({ length: 31 }, (_, i) => row(i, i > 20));
  const r = await post(createMarketFeedHandler(s.deps), { lat: 32.08, lng: 34.78, radius_km: 10, q: 'sony' });
  assertEquals(r.json.listings.length, 30);
  assertEquals(r.json.nextOffset, 30);
  assertEquals(r.json.listings[0].photoUrl, 'pub://public-listings/id-0/0.webp');
  assertEquals([r.json.listings[0].mine, r.json.listings[1].mine, r.json.listings[0].distanceKm], [true, false, 1.2]);
  assertEquals(r.json.listings[25].fallback, true);
  assertEquals(s.store.feedArgs[0]!.limit, 31);
  assertEquals(s.store.feedArgs[0]!.q, 'sony');
  assertEquals((await post(createMarketFeedHandler(s.deps), { lat: 32, lng: 34, radius_km: 7 })).status, 400);
  assertEquals((await post(createMarketFeedHandler(setup({ rateOk: false }).deps), { lat: 32, lng: 34, radius_km: 5 })).status, 429);
});

Deno.test('feed: listing detail visibility (blocked / hidden / owner) + clone check + mine', async () => {
  const s = setup();
  const h = createMarketFeedHandler(s.deps);
  const d = await post(h, { listing_id: LID, lat: 32.07, lng: 34.79 });
  assertEquals(d.json.listing.photoUrls.length, 2);
  assertEquals(d.json.listing.highClone, true, 'Apple AirPods → clone check tip');
  assertEquals(d.json.listing.snap.median, 720);
  assert(d.json.listing.distanceKm > 1 && d.json.listing.distanceKm < 2);
  s.store.blocked = true;
  assertEquals((await post(h, { listing_id: LID })).status, 404);
  s.store.blocked = false;
  s.store.rows.set(LID, listingRow({ moderation_status: 'hidden_auto' }));
  assertEquals((await post(h, { listing_id: LID })).status, 404);
  s.store.rows.set(LID, listingRow({ moderation_status: 'hidden_auto', user_id: UID, snap_brand: 'Sony', snap_model: 'XM5' }));
  const own = await post(h, { listing_id: LID });
  assertEquals([own.json.listing.mine, own.json.listing.highClone, own.json.listing.distanceKm], [true, false, 0]);
  const mine = await post(h, { mine: true });
  assertEquals(mine.json.listings[0].moderation, 'hidden_auto');
  assertEquals((await post(h, { listing_id: 'missing' })).status, 404);
});

Deno.test('chat-notify: pushes the recipient, never for blocked pairs or foreign messages', async () => {
  const s = setup();
  const h = createChatNotifyHandler(s.deps);
  assertEquals((await post(h, { message_id: 7 })).json, { sent: 1 });
  assertEquals(s.pushed[0]!.tokens, ['ExponentPushToken[abc]']);
  s.store.thread = { ...s.store.thread!, body: 'x'.repeat(200) };
  await post(h, { message_id: 7 });
  assertEquals((s.pushed[1]!.message as { body: string }).body.length, 118);
  s.store.thread = { ...s.store.thread!, blocked: true };
  assertEquals((await post(h, { message_id: 7 })).json, { sent: 0 });
  s.store.thread = { ...s.store.thread!, sender_id: OTHER };
  assertEquals((await post(h, { message_id: 7 })).status, 404);
  assertEquals((await post(h, { message_id: 'x' })).status, 400);
});

Deno.test('pointFrom: GeoJSON and EWKB hex', () => {
  assertEquals(pointFrom({ type: 'Point', coordinates: [34.78, 32.08] }), { lat: 32.08, lng: 34.78 });
  // SRID=4326;POINT(34.78 32.08) as little-endian EWKB
  const buf = new DataView(new ArrayBuffer(25));
  buf.setUint8(0, 1);
  buf.setUint32(1, 0x20000001, true);
  buf.setUint32(5, 4326, true);
  buf.setFloat64(9, 34.78, true);
  buf.setFloat64(17, 32.08, true);
  const hex = Array.from(new Uint8Array(buf.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
  assertEquals(pointFrom(hex), { lat: 32.08, lng: 34.78 });
  assertEquals(pointFrom(null), { lat: 0, lng: 0 });
});
