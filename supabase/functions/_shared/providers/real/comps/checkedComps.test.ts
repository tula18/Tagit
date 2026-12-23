import { assert, assertEquals, assertRejects } from '@std/assert';

import type { Comp, CompsQuery, CompsResult } from '../../types.ts';
import { CheckedCompsAdapter } from './checkedComps.ts';
import { type ListingSorter, anthropicSorter, createListingSorter } from './listingSorter.ts';

const comp = (title: string, price: number, kind: Comp['kind'] = 'active_used'): Comp => ({ source: 't', kind, title, price, shipping: 0, currency: 'ILS', condition: null, observedAt: '2026-12-23T00:00:00Z', url: null });
const query = (over: Partial<CompsQuery> = {}): CompsQuery => ({
  canonicalKey: 'general|aqara|hub m3|', searchQueries: { en: ['Aqara Hub M3'], he: ['רכזת אקארה M3'] }, gtin: null, region: 'IL', tier: 'lite', needsVisualSearch: true, imageUrl: 'https://x/y', timeoutMs: 1000, ...over,
});
const serper = { name: 'serper', ok: true, count: 1, ms: 1 };
function adapter(answers: Partial<CompsResult>[], sorter: ListingSorter | null = null) {
  const calls: CompsQuery[] = [];
  const inner = {
    name: 'VendorCompsAdapter', isMock: false, soldAvailable: false,
    fetchComps: (q: CompsQuery) => (calls.push(q), Promise.resolve({ comps: [], lensTitles: [], sources: [serper], ...answers[calls.length - 1] })),
  };
  return { calls, a: new CheckedCompsAdapter(inner, sorter) };
}
const NEW3 = [comp('Aqara Hub M3', 678, 'new_retail'), comp('רכזת Aqara M3 Hub', 680, 'new_retail'), comp('Aqara M3 Hub Matter', 700, 'new_retail')];

Deno.test('other models are thrown out by the title rule alone; the sorter sees only the rest', async () => {
  let asked: string[] = [];
  const { a, calls } = adapter([{ comps: [...NEW3, comp('Aqara Hub M2', 90), comp('Aqara E1 Zigbee 3.0 Hub', 96), comp('Aqara Hub M3 stand', 40), comp('Aqara M3 hub used', 260)] }], (_item, titles) => {
    asked = titles;
    return Promise.resolve({ same: titles.flatMap((t, i) => (t.includes('stand') ? [] : [i])), used: [] });
  });
  const r = await a.fetchComps(query());
  assert(!asked.some((t) => /M2|E1/.test(t)));
  assertEquals(r.comps.map((c) => c.price), [678, 680, 700, 260]);
  assertEquals([calls.length, r.weak, a.soldAvailable], [1, false, false]);
});

Deno.test('a shop\'s used or display unit does not count as the new price', async () => {
  const { a } = adapter([{ comps: [...NEW3, comp('Aqara Hub M3 תצוגה', 400, 'new_retail'), comp('Aqara Hub M3 used', 260)] }], (_i, t) => Promise.resolve({ same: t.map((_, i) => i), used: [3, 4] }));
  assertEquals((await a.fetchComps(query())).comps.map((c) => c.price), [678, 680, 700, 260]);
});

Deno.test('resale sites in the shopping results do not count as the new price', async () => {
  const { a } = adapter([{ comps: [...NEW3, { ...comp('Aqara Hub M3', 200, 'new_retail'), source: 'serper:eBay - someone' }, { ...comp('Aqara Hub M3', 260), source: 'ebay' }] }]);
  assertEquals((await a.fetchComps(query())).comps.map((c) => c.price), [678, 680, 700, 260]);
});

Deno.test('a shopping search full of wrong items is repeated once with the plain name', async () => {
  const junk = { comps: [comp('בקר תאורה', 119, 'new_retail'), comp('Aqara Hub M3 used', 260)] };
  const good = adapter([junk, { comps: NEW3 }]);
  const r = await good.a.fetchComps(query());
  assertEquals(r.comps.map((c) => c.price), [260, 678, 680, 700]);
  assertEquals([good.calls[1]!.searchQueries.he[0], good.calls[1]!.parts, good.calls[1]!.needsVisualSearch, r.weak], ['aqara hub m3', ['retail'], false, false]);

  const bad = adapter([junk, junk]);
  const r2 = await bad.a.fetchComps(query());
  assertEquals([bad.calls.length, r2.weak, r2.comps.map((c) => c.price)], [2, true, [260]]);

  const down = adapter([{ ...junk, sources: [{ ...serper, ok: false }] }]);
  await down.a.fetchComps(query());
  assertEquals(down.calls.length, 1, 'a shop search that failed is not a bad search');
});

Deno.test('a failing sorter keeps the rows that pass the title rule, only briefly', async () => {
  const { a } = adapter([{ comps: NEW3 }], () => Promise.reject(new Error('timeout')));
  const r = await a.fetchComps(query());
  assertEquals([r.comps.length, r.weak, r.sources.at(-1)!.ok], [3, true, false]);
});

Deno.test('photo-only searches and items without a name are passed through', async () => {
  const lens = adapter([{ comps: [comp('anything', 1)] }]);
  assertEquals((await lens.a.fetchComps(query({ parts: ['lens'] }))).comps.length, 1);
  const nameless = adapter([{ comps: [comp('Wooden table', 1)] }]);
  assertEquals((await nameless.a.fetchComps(query({ canonicalKey: 'furniture|||' }))).comps.length, 1);
});

Deno.test('sorter: sends numbered titles in groups, without prices, and needs a letter for every title', async () => {
  const bodies: string[] = [];
  const reply = (labels: (n: number) => string, stop = 'end_turn') => ((_u: unknown, init: RequestInit) => {
    const body = String(init.body);
    bodies.push(body);
    const text = JSON.stringify({ labels: labels(body.split('\\n').filter((l) => /^\d+: /.test(l)).length) });
    return Promise.resolve(new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: stop, content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
  const run = (f: typeof fetch, titles = ['Hub M3', 'Hub\nM2', 'Hub M3 used']) => anthropicSorter({ apiKey: 'k', model: 'claude-haiku-5-5', fetch: f })('aqara hub m3', titles);
  assertEquals(await run(reply(() => '0s 1x 2u')), { same: [0, 2], used: [2] });
  assert(bodies[0]!.includes('0: Hub M3\\n1: Hub M2'));
  bodies.length = 0;
  const many = await run(reply((n) => Array.from({ length: n }, (_, i) => `${i}${i === 0 ? 'u' : 's'}`).join(' ')), Array.from({ length: 70 }, (_, i) => `Hub ${i}`));
  assertEquals([bodies.length, many.same.length, many.used], [3, 70, [0, 34, 68]]);
  await assertRejects(() => run(reply(() => '0s 2u')));
  await assertRejects(() => run(reply(() => '0s 1x 2u', 'max_tokens')));
});

Deno.test('sorter is off unless LISTING_SORT=on with a Haiku 5 fast model', () => {
  const env = (over: Record<string, string>) => {
    const v: Record<string, string> = { LISTING_SORT: 'on', ANTHROPIC_API_KEY: 'k', AI_VISION_FAST_MODEL: 'claude-haiku-5-5', ...over };
    return { appEnv: 'staging', visionProvider: 'anthropic', visionFallback: 'none', get: (k: string) => v[k] } as Parameters<typeof createListingSorter>[0];
  };
  assert(createListingSorter(env({})));
  assertEquals(createListingSorter(env({ LISTING_SORT: '' })), null);
  assertEquals(createListingSorter(env({ AI_VISION_FAST_MODEL: 'claude-opus-5-5' })), null);
});
