/** VendorCompsAdapter against recorded vendor responses (no network) + orchestrator cache policy. */
import { assert, assertEquals } from '@std/assert';

import { COMPS_REV, type CompsStore, orchestrateComps } from '../../../scan/comps.ts';
import type { Comp, CompsQuery } from '../../types.ts';
import type { FetchLike } from '../vision/common.ts';
import { CircuitBreaker, parseMoney, VendorCompsAdapter } from './vendorComps.ts';

const KEYS = {
  scrapingdogKey: 'sd',
  searchapiKey: 'sa',
  serperKey: 'se',
  ebayClientId: 'id',
  ebayClientSecret: 'secret',
  compsapiKey: 'ca',
  trawlKey: 'tr',
};

const q = (over: Partial<CompsQuery> = {}): CompsQuery => ({
  canonicalKey: 'gaming|sony|playstation 5 slim|disc',
  searchQueries: { en: ['PS5 Slim Disc'], he: ['פלייסטיישן 5 סלים'] },
  gtin: null,
  region: 'IL',
  tier: 'lite',
  needsVisualSearch: false,
  imageUrl: null,
  timeoutMs: 4000,
  ...over,
});

function recorded(routes: Record<string, (url: URL, init?: RequestInit) => Response>): { f: FetchLike; hits: string[] } {
  const hits: string[] = [];
  const f: FetchLike = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    hits.push(url.host + url.pathname);
    const route = Object.keys(routes).find((k) => (url.host + url.pathname).includes(k));
    return Promise.resolve(route ? routes[route]!(url, init) : new Response('nope', { status: 500 }));
  };
  return { f, hits };
}

const SERPER = () => Response.json({ shopping: [{ title: 'PS5 Slim Disc 1TB', price: '₪2,199.00', source: 'KSP', link: 'https://ksp' }, { title: 'bad', price: '€10' }] });
const EBAY_TOKEN = () => Response.json({ access_token: 'tok', expires_in: 7200 });
const EBAY_SEARCH = () =>
  Response.json({
    itemSummaries: [
      { title: 'PS5 Slim Disc used', price: { value: '389.99', currency: 'USD' }, shippingOptions: [{ shippingCost: { value: '15.00' } }], condition: 'Used', itemWebUrl: 'u1' },
      { title: 'GBP listing', price: { value: '300', currency: 'GBP' } },
    ],
  });

Deno.test('parseMoney handles ₪/$/EU formats and rejects other currencies', () => {
  assertEquals(parseMoney('₪1,234.90', 'USD'), { value: 1234.9, currency: 'ILS' });
  assertEquals(parseMoney('$12.99', 'ILS'), { value: 12.99, currency: 'USD' });
  assertEquals(parseMoney('1.234,50 ₪', 'USD'), { value: 1234.5, currency: 'ILS' });
  assertEquals(parseMoney('€10', 'ILS'), null);
  assertEquals(parseMoney(0, 'ILS'), null);
});

Deno.test('lite: Serper retail ceiling (gl=il) + eBay Browse active listings', async () => {
  const r = recorded({ 'google.serper.dev/shopping': SERPER, '/oauth2/token': EBAY_TOKEN, '/item_summary/search': EBAY_SEARCH });
  const a = new VendorCompsAdapter(KEYS, r.f);
  const out = await a.fetchComps(q());
  assertEquals(out.comps.filter((c) => c.kind === 'new_retail').map((c) => [c.price, c.currency]), [[2199, 'ILS']]);
  assertEquals(out.comps.filter((c) => c.kind === 'active_used').map((c) => [c.price, c.shipping]), [[389.99, 15]]);
  assert(!r.hits.some((h) => h.includes('compsapi') || h.includes('scrapingdog')), 'no sold/lens vendors on lite');
  assertEquals(out.sources.map((s) => s.ok), [true, true]);
});

Deno.test('photo search: prices in other or unnamed currencies are dropped, their titles are kept', async () => {
  const prices = [
    { value: '₹23,496*', extracted_value: 23496, currency: '₹' }, { value: 'CA$90', extracted_value: 90, currency: '$' }, { extracted_value: 500 },
    { value: '€80', extracted_value: 80, currency: '€' }, { value: '₪678', extracted_value: 678, currency: '₪' }, { value: '$80', extracted_value: 80, currency: '$' },
  ];
  const lens = () => Response.json({ visual_matches: [...prices.map((price) => ({ title: 'Aqara Hub M3', price })), { title: 'x', price: 'Rs 900' }, { title: 'y', price: '$75.50' }] });
  const a = new VendorCompsAdapter(KEYS, recorded({ 'scrapingdog.com': lens }).f);
  const out = await a.fetchComps(q({ needsVisualSearch: true, imageUrl: 'https://x/y.jpg', parts: ['lens'] }));
  assertEquals(out.comps.map((x) => [x.price, x.currency]), [[678, 'ILS'], [80, 'USD'], [75.5, 'USD']]);
  assertEquals(out.lensTitles.length, 5);
});

Deno.test('full: CompsAPI fails → Trawl fallback; lens only when visual search is needed', async () => {
  const sold = () => Response.json({ results: [{ title: 'PS5 sold', price: 1800, currency: 'ILS', sold_at: '2026-12-01T00:00:00Z' }] });
  const lens = () => Response.json({ visual_matches: [{ title: 'Sony PS5 Slim', price: { extracted_value: 2000, currency: '₪' } }] });
  const r = recorded({ 'google.serper.dev': SERPER, 'api.trawl.dev': sold, 'scrapingdog.com': lens });
  const a = new VendorCompsAdapter(KEYS, r.f);
  const out = await a.fetchComps(q({ tier: 'full', needsVisualSearch: true, imageUrl: 'https://img' }));
  assertEquals(out.comps.filter((c) => c.kind === 'sold').map((c) => c.source), ['trawl']);
  assertEquals(out.lensTitles, ['Sony PS5 Slim']);
  assertEquals(out.sources.map((s) => `${s.name}:${s.ok}`).sort(), ['compsapi:false', 'scrapingdog:true', 'serper:true', 'trawl:true']);
});

Deno.test('vendor timeouts degrade to fewer comps; circuit breaker opens after 3 failures', async () => {
  const hang: FetchLike = (_i, init) => new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
  const a = new VendorCompsAdapter(KEYS, hang);
  const out = await a.fetchComps(q({ timeoutMs: 20 }));
  assertEquals([out.comps.length, out.sources.every((s) => !s.ok)], [0, true]);
  let t = 0;
  const b = new CircuitBreaker(3, 1000, () => t);
  b.failure('x');
  b.failure('x');
  assertEquals(b.isOpen('x'), false);
  b.failure('x');
  assertEquals(b.isOpen('x'), true);
  t = 1001;
  assertEquals(b.isOpen('x'), false, 'half-open after cool-down');
});

class Store implements CompsStore {
  row: Awaited<ReturnType<CompsStore['lookup']>> = null;
  upserts = 0;
  lookup() {
    return Promise.resolve(this.row);
  }
  upsert() {
    this.upserts++;
    return Promise.resolve();
  }
  tagitSold() {
    return Promise.resolve([{ source: 'tagit', kind: 'tagit_sold', title: 't', price: 1, shipping: 0, currency: 'ILS', condition: null, observedAt: '2026-12-10T00:00:00Z', url: null } as Comp]);
  }
}

const adapter = (comps: Comp[]) => {
  const calls: CompsQuery[] = [];
  return { calls, name: 'a', isMock: true, fetchComps: (qq: CompsQuery) => (calls.push(qq), Promise.resolve({ comps, lensTitles: [], sources: [] })) };
};
const c = (kind: Comp['kind'], price: number): Comp => ({ source: 's', kind, title: 't', price, shipping: 0, currency: 'ILS', condition: null, observedAt: '2026-12-01T00:00:00Z', url: null });
const NOW = Date.parse('2026-12-18T00:00:00Z');
const DAY = 86_400_000;

Deno.test('orchestrator: fresh hit, stale-while-revalidate (lite ≤ 2×TTL), full needs sold proof, high-variance top-up', async () => {
  const store = new Store();
  const ad = adapter([c('active_used', 100)]);
  store.row = { normalizedKey: 'k', compsJson: [{ ...c('active_used', 90), rev: COMPS_REV }], createdAt: new Date(NOW - DAY).toISOString(), expiresAt: new Date(NOW + DAY).toISOString(), match: 'exact' };
  const hit = await orchestrateComps({ adapter: ad, store, query: q(), category: 'gaming', nowMs: NOW });
  assertEquals([hit.cache, ad.calls.length, hit.comps.some((x) => x.kind === 'tagit_sold')], ['hit', 0, true]);

  store.row = { ...store.row, createdAt: new Date(NOW - 20 * DAY).toISOString(), expiresAt: new Date(NOW - 6 * DAY).toISOString() };
  const stale = await orchestrateComps({ adapter: ad, store, query: q(), category: 'gaming', nowMs: NOW });
  assertEquals(stale.cache, 'stale');
  await stale.revalidate;
  assertEquals([ad.calls.length, store.upserts], [1, 1]);

  const full = await orchestrateComps({ adapter: ad, store, query: q({ tier: 'full' }), category: 'gaming', nowMs: NOW });
  assertEquals(full.cache, 'refreshed', 'lite-only cache cannot serve a full scan');

  const wide = adapter([c('active_used', 100), c('active_used', 300), c('active_used', 120), c('active_used', 400), c('sold', 200)]);
  store.row = null;
  await orchestrateComps({ adapter: wide, store, query: q(), category: 'gaming', nowMs: NOW });
  assertEquals(wide.calls.map((x) => x.parts ?? 'all'), ['all', ['sold']], 'IQR/median > 0.5 → sold top-up');
});

Deno.test('orchestrator: saved prices are ignored when unchecked or of another model; a bad search is kept one day', async () => {
  const saved = { compsJson: [{ ...c('active_used', 90), rev: COMPS_REV }], createdAt: new Date(NOW - DAY).toISOString(), expiresAt: new Date(NOW + DAY).toISOString() };
  const run = async (row: Awaited<ReturnType<CompsStore['lookup']>>, weak = false) => {
    let kept: Parameters<CompsStore['upsert']>[0] | null = null;
    const store: CompsStore = { lookup: () => Promise.resolve(row), upsert: (x) => ((kept = x), Promise.resolve()), tagitSold: () => Promise.resolve([]) };
    const ad = { name: 'a', isMock: true, fetchComps: () => Promise.resolve({ comps: [c('active_used', 100)], lensTitles: [], sources: [], weak }) };
    const r = await orchestrateComps({ adapter: ad, store, query: q({ canonicalKey: 'general|aqara|hub m3|' }), category: 'general', nowMs: NOW });
    return { cache: r.cache, kept: kept as Parameters<CompsStore['upsert']>[0] | null };
  };
  assertEquals((await run({ ...saved, normalizedKey: 'general|aqara|hub m3|black', match: 'trgm' })).cache, 'hit');
  assertEquals((await run({ ...saved, normalizedKey: 'general|aqara|hub m2|', match: 'trgm' })).cache, 'refreshed');
  const old = await run({ ...saved, compsJson: [c('active_used', 90)], normalizedKey: 'general|aqara|hub m3|', match: 'exact' });
  assertEquals([old.cache, old.kept?.ttlDays, old.kept?.comps.map((x) => x.rev)], ['refreshed', 21, [COMPS_REV]]);
  assertEquals((await run(null, true)).kept?.ttlDays, 1);
});

Deno.test('no CompsAPI/Trawl key: full tier falls back to eBay active listings (never calls a sold vendor)', async () => {
  const r = recorded({ 'google.serper.dev/shopping': SERPER, '/oauth2/token': EBAY_TOKEN, '/item_summary/search': EBAY_SEARCH });
  const a = new VendorCompsAdapter({ ...KEYS, compsapiKey: '', trawlKey: '' }, r.f);
  assertEquals(a.soldAvailable, false);
  const out = await a.fetchComps(q({ tier: 'full' }));
  assert(!r.hits.some((h) => h.includes('compsapi') || h.includes('trawl')), 'no sold vendor without a key');
  assertEquals(out.comps.some((c) => c.kind === 'sold'), false);
  assertEquals(out.comps.filter((c) => c.kind === 'active_used').length, 1);
  assertEquals(VendorCompsAdapter.partsFor(q({ parts: ['sold'] }), false), ['active']);
  assertEquals(VendorCompsAdapter.partsFor(q({ tier: 'full' }), true), ['retail', 'sold']);
});

Deno.test('orchestrator: no sold vendor → no high-variance sold top-up call', async () => {
  let calls = 0;
  const wide: Comp[] = [100, 300, 600, 900, 1500].map((price) => ({ source: 'ebay', kind: 'active_used', title: 't', price, shipping: 0, currency: 'USD', condition: null, observedAt: '2026-12-01T00:00:00Z', url: null }));
  const adapter = {
    name: 'VendorCompsAdapter',
    isMock: false,
    soldAvailable: false,
    fetchComps: () => (calls++, Promise.resolve({ comps: wide, lensTitles: [], sources: [] })),
  };
  const store: CompsStore = { lookup: () => Promise.resolve(null), upsert: () => Promise.resolve(), tagitSold: () => Promise.resolve([]) };
  await orchestrateComps({ adapter, store, query: q(), category: 'gaming', nowMs: Date.now() });
  assertEquals(calls, 1);
});

const USED_SHOPPING = (url: URL) => {
  assertEquals(url.searchParams.get('engine'), 'google_shopping');
  assertEquals(url.searchParams.get('condition'), 'used');
  assertEquals(url.searchParams.get('gl'), 'us');
  return Response.json({
    shopping_results: [
      { title: 'Logitech G923 Racing Wheel&Pedals', price: '$184.94', extracted_price: 184.94, condition: 'Pre-owned', seller: 'eBay - skater5269', product_link: 'p1' },
      { title: 'Logitech G923 Trueforce', extracted_price: 240, condition: 'Refurbished', seller: 'Back Market' },
      { title: 'Logitech G923 new in box', extracted_price: 279, seller: 'Best Buy' }, // no condition → new: dropped
    ],
  });
};

Deno.test('eBay unavailable → SearchAPI used Google Shopping (US, pre-owned rows only); never when eBay works', async () => {
  const noEbay = recorded({ 'google.serper.dev': SERPER, 'searchapi.io': USED_SHOPPING });
  const a = new VendorCompsAdapter({ ...KEYS, ebayClientId: '', ebayClientSecret: '' }, noEbay.f);
  const r = await a.fetchComps(q());
  const used = r.comps.filter((c) => c.kind === 'active_used');
  assertEquals(used.map((c) => [c.price, c.currency, c.source]), [
    [184.94, 'USD', 'gshop_used:eBay - skater5269'],
    [240, 'USD', 'gshop_used:Back Market'],
  ]);
  assert(r.sources.some((s) => s.name === 'ebay' && !s.ok));
  assert(r.sources.some((s) => s.name === 'searchapi_used' && s.ok && s.count === 2));

  const withEbay = recorded({ 'google.serper.dev': SERPER, 'identity/v1/oauth2': EBAY_TOKEN, 'item_summary/search': EBAY_SEARCH, 'searchapi.io': USED_SHOPPING });
  await new VendorCompsAdapter(KEYS, withEbay.f).fetchComps(q());
  assert(!withEbay.hits.some((h) => h.includes('searchapi.io')), 'eBay works → no SearchAPI credit spent');
});

Deno.test('orchestrator: retail-only sets are never cached, and a cached retail-only set is re-fetched', async () => {
  const store = new Store();
  const retailOnly = adapter([c('new_retail', 1500)]);
  await orchestrateComps({ adapter: retailOnly, store, query: q(), category: 'gaming', nowMs: NOW });
  assertEquals(store.upserts, 0, 'nothing to value → not pinned for the TTL');

  store.row = { normalizedKey: 'k', compsJson: [c('new_retail', 1500)], createdAt: new Date(NOW - DAY).toISOString(), expiresAt: new Date(NOW + DAY).toISOString(), match: 'exact' };
  const used = adapter([c('active_used', 100)]);
  const r = await orchestrateComps({ adapter: used, store, query: q(), category: 'gaming', nowMs: NOW });
  assertEquals([r.cache, used.calls.length, store.upserts], ['refreshed', 1, 1]);
});
