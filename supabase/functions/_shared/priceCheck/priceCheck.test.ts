/**
 * POST /price-check: the REAL handler + dev providers (MockCompsAdapter, real Stage B), an in-memory
 * comps cache and an in-memory metering store with the same semantics as price_check_consume.
 * Zero network, zero vision calls.
 */
import { assert, assertEquals, assertExists } from '@std/assert';
import type { PriceCheckResponse, PriceCheckSuggestion } from '@tagit/shared/priceCheck/index.ts';

import { loadServerEnv } from '../env.ts';
import type { AuthLookup } from '../fn.ts';
import { catalogKey, devCatalog, mockComps, PRICE_CATALOG } from '../providers/dev/fixtures.ts';
import type { MockCompsAdapter, MockVisionAdapter } from '../providers/dev/mockVision.ts';
import { createServerProviders } from '../providers/index.ts';
import type { Comp } from '../providers/types.ts';
import { COMPS_REV, type CacheRow } from '../scan/comps.ts';
import type { ScanStore } from '../scan/store.ts';
import { type ConsumeResult, createPriceCheckHandler, exactCatalogMatch, type PriceCheckStore } from './handlers.ts';

const UID = '22222222-2222-4222-8222-222222222222';
const UID2 = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-19T09:00:00Z');

const outbound: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request) => {
  outbound.push(input instanceof Request ? input.url : String(input));
  return Promise.reject(new Error('network disabled in price-check tests'));
}) as typeof fetch;
addEventListener('unload', () => (globalThis.fetch = realFetch));

const iphone13 = PRICE_CATALOG.find((e) => e.title === 'Apple iPhone 13')!;
const IPHONE13 = catalogKey(iphone13);
const CATALOG = devCatalog();

/** In-memory twin of item_cache + price_checks (same rules as the SQL functions). */
class Memory implements PriceCheckStore {
  cache = new Map<string, CacheRow & { title: string | null; category: string }>();
  rows: { user: string; device: string | null; key: string }[] = [];
  pro = new Set<string>();

  seed() {
    for (const c of CATALOG) {
      this.cache.set(c.key, {
        normalizedKey: c.key,
        compsJson: mockComps(c.key, 'IL', 'full', NOW).filter((x) => x.kind === 'active_used' || x.kind === 'new_retail').map((x) => ({ ...x, rev: COMPS_REV })),
        createdAt: new Date(NOW).toISOString(),
        expiresAt: new Date(NOW + 14 * 86_400_000).toISOString(),
        match: 'exact',
        title: c.title,
        category: c.category,
      });
    }
  }
  suggest(q: string): Promise<PriceCheckSuggestion[]> {
    const n = q.toLowerCase();
    return Promise.resolve(
      [...this.cache.values()]
        .filter((r) => r.title && r.title.toLowerCase().includes(n))
        .map((r) => ({ key: r.normalizedKey, title: r.title!, category: r.category as PriceCheckSuggestion['category'], medianPrice: null, currency: 'ILS' as const, sampleSize: 5 })),
    );
  }
  item(key: string) {
    const r = this.cache.get(key);
    return Promise.resolve(r ? { title: r.title, category: r.category } : null);
  }
  consume(i: Parameters<PriceCheckStore['consume']>[0]): Promise<ConsumeResult> {
    const pro = this.pro.has(i.userId);
    const limit = pro ? 100 : 3;
    const mine = this.rows.filter((r) => r.user === i.userId || (!pro && i.deviceKey !== null && r.device === i.deviceKey));
    const keys = new Set(mine.map((r) => r.key));
    const repeat = keys.has(i.key);
    let used = keys.size;
    const allowed = repeat || used < limit;
    if (i.commit && allowed) {
      this.rows.push({ user: i.userId, device: i.deviceKey, key: i.key });
      if (!repeat) used++;
    }
    return Promise.resolve({ allowed, pro, used, limit, repeat });
  }
}

function setup(opts: { rateOk?: boolean; env?: Record<string, string> } = {}) {
  const env = loadServerEnv((k) =>
    ({ APP_ENV: 'dev', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SERVICE_ROLE_KEY: 'k', DEVICE_KEY_PEPPER: 'pepper', DEV_MOCK_LATENCY_MS: '0', ...opts.env })[k]
  );
  const providers = createServerProviders(env);
  const mem = new Memory();
  mem.seed();
  let uid: string | null = UID;
  const store = {
    marketRegion: () => Promise.resolve('IL' as const),
    fxIlsPerUsd: () => Promise.resolve(3.39),
    lookup: (q: { key: string }) => Promise.resolve(mem.cache.get(q.key) ?? null),
    upsert: (r: { key: string; comps: Comp[]; ttlDays: number; title?: string | null; category: string }) => {
      mem.cache.set(r.key, {
        normalizedKey: r.key,
        compsJson: r.comps,
        createdAt: new Date(NOW).toISOString(),
        expiresAt: new Date(NOW + r.ttlDays * 86_400_000).toISOString(),
        match: 'exact',
        title: r.title ?? null,
        category: r.category,
      });
      return Promise.resolve();
    },
    tagitSold: () => Promise.resolve([] as Comp[]),
  } as unknown as ScanStore;
  const handler = createPriceCheckHandler({
    resolve: () => ({ env, providers }),
    auth: (() => Promise.resolve(uid ? { id: uid, isAnonymous: false } : null)) as AuthLookup,
    store,
    rateLimit: () => Promise.resolve(opts.rateOk ?? true),
    attestKeys: { get: () => Promise.resolve(null), record: () => Promise.resolve(true) },
    fallbackVision: () => null,
    background: () => {},
    now: () => NOW,
    priceStore: mem,
  });
  const call = async (body: unknown, device?: string) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (device) Object.assign(headers, { 'x-tagit-platform': 'android', 'x-tagit-device': device });
    const res = await handler(new Request('http://local/price-check', { method: 'POST', headers, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as PriceCheckResponse & { error?: { code: string }; usage: PriceCheckResponse['usage'] } };
  };
  return {
    mem,
    call,
    as: (id: string | null) => (uid = id),
    vision: providers.vision as MockVisionAdapter,
    comps: providers.comps as MockCompsAdapter,
  };
}

Deno.test('price-check: catalog key → 3 tiers × 3 conditions, metered, $0 vision', async () => {
  const t = setup();
  const r = await t.call({ key: IPHONE13, condition: 'good' });
  assertEquals(r.status, 200);
  const b = r.body;
  assertEquals(b.item, { key: IPHONE13, title: 'Apple iPhone 13', category: 'phones', source: 'catalog' });
  assertEquals(b.currency, 'ILS');
  const { like_new: ln, good: g, fair: f } = b.valuations;
  assertEquals(g.status, 'ok');
  assert(g.quickSale <= g.fairPrice && g.fairPrice <= g.topDollar, 'tiers ordered');
  assert(ln.fairPrice > g.fairPrice && g.fairPrice > f.fairPrice, 'condition ordered');
  assert(g.demandScore >= 0 && g.demandScore <= 100);
  assertEquals(b.usage, { plan: 'free', used: 1, limit: 3, remaining: 2, repeat: false });
  assertEquals(b.verdict, null);
  assertEquals(b.cache, 'hit');
  assertEquals(t.vision.calls.length, 0, 'Stage A never runs');
  assertEquals(outbound, []);
});

Deno.test('price-check: NEW_PRICE_ESTIMATE=on uses new prices, also when nobody sells it used; off = no price', async () => {
  const shop = (i: number): Comp => ({ source: `shop ${i}`, kind: 'new_retail', title: 'Apple iPhone 13 128GB', price: 1700, shipping: 0, currency: 'ILS', condition: 'new', observedAt: new Date(NOW).toISOString(), url: null });
  const run = async (env: Record<string, string>) => {
    const t = setup({ env });
    t.mem.cache.clear();
    t.comps.fetchComps = () => Promise.resolve({ comps: [1, 2, 3, 4].map(shop), lensTitles: [], sources: [] });
    return (await t.call({ key: IPHONE13, condition: 'good' })).body;
  };
  const on = await run({ NEW_PRICE_ESTIMATE: 'on' });
  assertEquals([on.valuations.good.status, on.valuations.good.n, on.valuations.good.newPrices, on.usage.used], ['ok', 0, 4, 1]);
  assert(on.valuations.good.fairPrice < 1700 && on.valuations.good.fairPrice > on.valuations.fair.fairPrice);
  const off = await run({});
  assertEquals([off.valuations.good.status, off.valuations.good.newPrices, off.usage.used], ['insufficient_comps', undefined, 0]);
});

Deno.test('price-check: asking price → Deal Verdict (overpriced with counter-offer, steal with savings)', async () => {
  const t = setup();
  const g = (await t.call({ key: IPHONE13 })).body.valuations.good;
  const over = (await t.call({ key: IPHONE13, asking_price: Math.round(g.topDollar * 1.3) })).body.verdict!;
  assertEquals(over.kind, 'overpriced');
  assert(over.offer < over.asking && over.offer <= g.fairPrice);
  const steal = (await t.call({ key: IPHONE13, asking_price: Math.round(g.quickSale * 0.8) })).body.verdict!;
  assertEquals(steal.kind, 'steal');
  assertEquals(steal.savings, g.fairPrice - steal.asking);
  const fair = (await t.call({ key: IPHONE13, asking_price: g.fairPrice })).body;
  assertEquals(fair.verdict!.kind, 'fair');
  assertEquals(fair.usage.used, 1, 're-checking the same item is free');
  assertEquals(fair.usage.repeat, true);
});

Deno.test('price-check: free text auto-matches the catalog only on an exact name', async () => {
  const t = setup();
  const exact = await t.call({ query: 'iphone 13' });
  assertEquals(exact.body.item.source, 'catalog');
  assertEquals(exact.body.item.key, IPHONE13);

  // "iPhone 13 Pro" must not borrow the iPhone 13's comps → free text → mock has no data → not charged.
  const pro = await t.call({ query: 'iPhone 13 Pro' });
  assertEquals(pro.status, 200);
  assertEquals(pro.body.item.source, 'free_text');
  assertEquals(pro.body.item.category, 'phones');
  assertEquals(pro.body.valuations.good.status, 'insufficient_comps');
  assertEquals(pro.body.usage.used, 1, 'no valuation → no charge');
});

Deno.test('price-check: Free = 3 distinct items/day, per account AND device; 402 with usage', async () => {
  const t = setup();
  const keys = CATALOG.slice(5, 9).map((c) => c.key);
  for (let i = 0; i < 3; i++) assertEquals((await t.call({ key: keys[i] }, 'device-aaaa-1111')).status, 200);
  const blocked = await t.call({ key: keys[3] }, 'device-aaaa-1111');
  assertEquals(blocked.status, 402);
  assertEquals(blocked.body.error!.code, 'PRICE_CHECK_LIMIT');
  assertEquals(blocked.body.usage, { plan: 'free', used: 3, limit: 3, remaining: 0, repeat: false });
  assertEquals((await t.call({ key: keys[0] }, 'device-aaaa-1111')).status, 200, 'an item already checked today stays free');

  // A fresh guest account on the same phone does not reset the day.
  t.as(UID2);
  assertEquals((await t.call({ key: keys[3] }, 'device-aaaa-1111')).status, 402);
  // …while that account on another phone starts at zero.
  assertEquals((await t.call({ key: keys[3] }, 'device-bbbb-2222')).status, 200);
});

Deno.test('price-check: Pro gets sold comps and the 100/day fair-use cap', async () => {
  const t = setup();
  t.mem.pro.add(UID);
  const r = await t.call({ key: catalogKey(PRICE_CATALOG[0]!) });
  assertEquals(r.status, 200);
  assertEquals(r.body.usage.plan, 'pro');
  assertEquals(r.body.usage.limit, 100);
  assertEquals(r.body.valuations.good.proof, 'sold', 'Pro valuations rest on sold comps');
  assertEquals(r.body.cache, 'refreshed', 'a lite-only cached set is topped up for Pro');
});

Deno.test('price-check: cache miss → CompsAdapter once, then item_cache hit with the display title', async () => {
  const t = setup();
  const key = catalogKey(PRICE_CATALOG[3]!);
  t.mem.cache.delete(key);
  const first = await t.call({ key });
  assertEquals(first.body.cache, 'miss');
  assertEquals(t.comps.calls, 1);
  const second = await t.call({ key });
  assertEquals(second.body.cache, 'hit');
  assertEquals(t.comps.calls, 1);
});

Deno.test('price-check: auth, validation and rate limit', async () => {
  const t = setup();
  t.as(null);
  assertEquals((await t.call({ key: IPHONE13 })).status, 401);
  t.as(UID);
  assertEquals((await t.call({})).status, 400);
  assertEquals((await t.call({ query: 'x' })).status, 400);
  assertEquals((await t.call({ key: IPHONE13, condition: 'broken' })).status, 400);
  const limited = setup({ rateOk: false });
  assertEquals((await limited.call({ key: IPHONE13 })).status, 429);
});

Deno.test('exactCatalogMatch', () => {
  const s = (key: string, title: string): PriceCheckSuggestion => ({ key, title, category: 'phones', medianPrice: null, currency: 'ILS', sampleSize: 5 });
  const ip = s(IPHONE13, 'Apple iPhone 13');
  assert(exactCatalogMatch('iPhone 13', ip));
  assert(exactCatalogMatch('apple iphone 13', ip));
  assert(!exactCatalogMatch('iPhone 13 Pro', ip));
  assert(!exactCatalogMatch('iPhone', ip));
  assert(!exactCatalogMatch('', ip));
  assertExists(CATALOG.find((c) => c.key === IPHONE13));
});
