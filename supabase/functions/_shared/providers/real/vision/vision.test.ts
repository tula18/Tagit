/**
 * Stage A contract test (spec §7.5): the same fixture set runs through all four adapters — the mock
 * live, the three real adapters against recorded provider responses (no network) — and every result
 * must be the identical, Zod-valid Stage A object. Plus error classification and the §7.5 routing.
 */
import { assert, assertEquals, assertRejects } from '@std/assert';
import { StageASchema } from '@tagit/shared/schemas/stageA.ts';

import { FIXTURE_ITEMS, mockStageA } from '../../dev/fixtures.ts';
import { MockVisionAdapter } from '../../dev/mockVision.ts';
import type { VisionProviderAdapter, VisionRequest } from '../../types.ts';
import { AnthropicVisionAdapter, thinkingParams } from './anthropic.ts';
import { type FetchLike, VisionProviderError, bytesToBase64 } from './common.ts';
import { GeminiVisionAdapter } from './gemini.ts';
import { OpenAIVisionAdapter } from './openai.ts';
import { StageAFailedError, runStageA } from '../../../scan/visionPipeline.ts';

/** One dHash per fixture item (bucket = value % 5). */
const DHASHES = FIXTURE_ITEMS.map((_, i) => i.toString(16).padStart(16, '0'));

const req = (dhash: string, over: Partial<VisionRequest> = {}): VisionRequest => ({
  images: [
    { slot: 'front', mimeType: 'image/webp', signedUrl: 'https://media.example/temp-scans/u/s/front.webp' },
    { slot: 'label', mimeType: 'image/webp', base64: 'UklGRg==' },
  ],
  ocrText: 'CFI-2016A',
  locale: 'en',
  tier: 'fast',
  timeoutMs: 4000,
  dhash,
  ...over,
});

interface Captured {
  url: string;
  body: Record<string, unknown> | null;
  headers: Headers;
}

/** Recorded-response replay: answers provider calls with the expected fixture, captures requests. */
function recorder(respond: (url: string, body: Record<string, unknown> | null) => Response): { fetch: FetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  const f: FetchLike = async (input, init) => {
    const r = input instanceof Request ? input : new Request(input, init);
    const text = r.method === 'GET' ? '' : await r.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    calls.push({ url: r.url, body, headers: r.headers });
    return respond(r.url, body);
  };
  return { fetch: f, calls };
}

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const img = () => new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3]));

const anthropicMsg = (text: string, stop = 'end_turn') =>
  jsonRes({
    id: 'msg_rec',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-4-5',
    content: [{ type: 'text', text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1800, output_tokens: 420 },
  });
const geminiMsg = (text: string, finishReason = 'STOP') =>
  jsonRes({ candidates: [{ content: { parts: [{ text }] }, finishReason }], usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 400 } });
const openaiMsg = (text: string) =>
  jsonRes({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 1600, output_tokens: 410 } });

const cfg = (f: FetchLike) => ({ apiKey: 'test-key', fastModel: 'fast-m', escalationModel: 'esc-m', fetch: f, baseUrl: 'https://provider.test' });

function makeAll(expected: (dhash: string) => string): { adapters: VisionProviderAdapter[]; captures: Record<string, Captured[]> } {
  let current = '';
  const pick = () => expected(current);
  const a = recorder((url) => (url.includes('/v1/messages') ? anthropicMsg(pick()) : img()));
  const g = recorder((url) => (url.includes('generateContent') ? geminiMsg(pick()) : img()));
  const o = recorder(() => openaiMsg(pick()));
  const wrap = (ad: VisionProviderAdapter): VisionProviderAdapter => ({
    name: ad.name,
    isMock: ad.isMock,
    provider: ad.provider,
    identify: (r) => {
      current = r.dhash ?? '';
      return ad.identify(r);
    },
  });
  return {
    adapters: [
      new MockVisionAdapter({ latencyMs: 0, defaultScenario: 'default' }),
      wrap(new AnthropicVisionAdapter(cfg(a.fetch))),
      wrap(new GeminiVisionAdapter(cfg(g.fetch))),
      wrap(new OpenAIVisionAdapter(cfg(o.fetch))),
    ],
    captures: { anthropic: a.calls, gemini: g.calls, openai: o.calls },
  };
}

Deno.test('contract: all four adapters return the identical Zod-valid Stage A for every fixture', async () => {
  const { adapters } = makeAll((dhash) => JSON.stringify({ ...mockStageA('default', dhash, 'fast'), canonical_key: 'PROVIDER FORMATTED' }));
  for (const dhash of DHASHES) {
    const results = await Promise.all(adapters.map((a) => a.identify(req(dhash))));
    for (const r of results) assert(StageASchema.safeParse(r.stageA).success, `${r.provider} output is schema-valid`);
    const [mock, ...real] = results;
    for (const r of real) assertEquals(r.stageA, mock!.stageA, `${r.provider} == mock for ${dhash}`);
    assertEquals(results.map((r) => r.provider), ['mock', 'anthropic', 'gemini', 'openai']);
  }
});

Deno.test('contract: requests carry the schema, security prompt and the right photos per tier', async () => {
  const { adapters, captures } = makeAll((d) => JSON.stringify(mockStageA('default', d, 'fast')));
  for (const a of adapters.slice(1)) await a.identify(req(DHASHES[1]!));
  for (const a of adapters.slice(1)) await a.identify(req(DHASHES[1]!, { tier: 'escalation' }));

  const anth = captures.anthropic!.filter((c) => c.url.includes('/v1/messages'));
  assertEquals(anth[0]!.headers.get('authorization'), 'Bearer test-key');
  assertEquals(anth[0]!.body!.model, 'fast-m');
  assertEquals(anth[1]!.body!.model, 'esc-m');
  const fmt = (anth[0]!.body!.output_config as { format: { type: string; schema: unknown } }).format;
  assertEquals(fmt.type, 'json_schema');
  assert(String(anth[0]!.body!.system).includes('SECURITY RULES'));
  const anthImages = (b: Record<string, unknown>) => ((b.messages as { content: { type: string }[] }[])[0]!.content).filter((c) => c.type === 'image');
  assertEquals(anthImages(anth[0]!.body!).length, 1, 'fast = Photo 1 only');
  assertEquals(anthImages(anth[1]!.body!).length, 2, 'escalation = all photos');

  const gem = captures.gemini!.filter((c) => c.url.includes('generateContent'));
  assert(gem[0]!.url.includes('/models/fast-m:generateContent'));
  assertEquals(gem[0]!.headers.get('x-goog-api-key'), 'test-key');
  const gc = gem[0]!.body!.generationConfig as { responseMimeType: string; responseSchema: Record<string, unknown> };
  assertEquals(gc.responseMimeType, 'application/json');
  assert(!JSON.stringify(gc.responseSchema).includes('anyOf'));
  assertEquals(captures.gemini!.filter((c) => c.url.includes('media.example')).length >= 1, true, 'Gemini inlines fetched image bytes');

  const oai = captures.openai!;
  assertEquals(oai[0]!.headers.get('authorization'), 'Bearer test-key');
  const tf = (oai[0]!.body!.text as { format: { strict: boolean; name: string } }).format;
  assertEquals([tf.strict, tf.name], [true, 'stage_a']);
});

Deno.test('errors: 5xx/429 → http_5xx (fallback-eligible), 4xx → hard, refusal, schema, timeout', async () => {
  const anth = (res: () => Response) => new AnthropicVisionAdapter(cfg(recorder(() => res()).fetch));
  const e5 = await assertRejects(() => anth(() => jsonRes({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }, 529)).identify(req(DHASHES[0]!)), VisionProviderError);
  assertEquals([e5.kind, e5.fallbackEligible], ['http_5xx', true]);
  const e4 = await assertRejects(() => anth(() => jsonRes({ type: 'error', error: { type: 'authentication_error', message: 'x' } }, 401)).identify(req(DHASHES[0]!)), VisionProviderError);
  assertEquals([e4.kind, e4.fallbackEligible], ['http_4xx', false]);
  const ref = await assertRejects(() => anth(() => anthropicMsg('', 'refusal')).identify(req(DHASHES[0]!)), VisionProviderError);
  assertEquals(ref.kind, 'refusal');
  const sch = await assertRejects(() => anth(() => anthropicMsg('{"brand":1}')).identify(req(DHASHES[0]!)), VisionProviderError);
  assertEquals([sch.kind, sch.fallbackEligible], ['schema', true]);

  const gemSafety = new GeminiVisionAdapter(cfg(recorder((u) => (u.includes('generateContent') ? geminiMsg('', 'SAFETY') : img())).fetch));
  assertEquals((await assertRejects(() => gemSafety.identify(req(DHASHES[0]!)), VisionProviderError)).kind, 'refusal');
  const oaiRef = new OpenAIVisionAdapter(cfg(recorder(() => jsonRes({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] })).fetch));
  assertEquals((await assertRejects(() => oaiRef.identify(req(DHASHES[0]!)), VisionProviderError)).kind, 'refusal');
  const oaiBad = new OpenAIVisionAdapter(cfg(recorder(() => jsonRes({}, 503)).fetch));
  assertEquals((await assertRejects(() => oaiBad.identify(req(DHASHES[0]!)), VisionProviderError)).kind, 'http_5xx');

  const hang: FetchLike = (_i, init) =>
    new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  const slow = new OpenAIVisionAdapter(cfg(hang));
  const to = await assertRejects(() => slow.identify(req(DHASHES[0]!, { timeoutMs: 30 })), VisionProviderError);
  assertEquals([to.kind, to.fallbackEligible], ['timeout', true]);
});

Deno.test('bytesToBase64 is standard padded base64', () => {
  assertEquals(bytesToBase64(new TextEncoder().encode('ab')), 'YWI=');
  assertEquals(bytesToBase64(new TextEncoder().encode('abc')), 'YWJj');
});

// --- §7.5 routing ------------------------------------------------------------------------------
const fake = (provider: 'anthropic' | 'gemini', impl: (r: VisionRequest) => Promise<number>): VisionProviderAdapter & { seen: VisionRequest[] } => {
  const seen: VisionRequest[] = [];
  return {
    name: provider,
    isMock: false,
    provider,
    seen,
    identify: async (r) => {
      seen.push(r);
      const conf = await impl(r);
      return { stageA: { ...mockStageA('default', DHASHES[0], 'fast'), id_confidence: conf }, provider, model: r.model ?? r.tier, latencyMs: 1 };
    },
  };
};
const input = { images: req('0').images, locale: 'en' as const, dhash: DHASHES[0] };

Deno.test('routing: confident fast result → no escalation', async () => {
  const p = fake('anthropic', () => Promise.resolve(0.95));
  const r = await runStageA({ primary: p, fallback: null }, input);
  assertEquals([r.escalated, r.usedFallback, p.seen.map((s) => s.tier)], [false, false, ['fast']]);
});

Deno.test('routing: < 0.85 escalates within the provider; keeps the more confident result', async () => {
  const p = fake('anthropic', (r) => Promise.resolve(r.tier === 'fast' ? 0.6 : 0.9));
  const r = await runStageA({ primary: p, fallback: null }, input);
  assertEquals([r.escalated, r.result.stageA.id_confidence, p.seen.map((s) => s.tier)], [true, 0.9, ['fast', 'escalation']]);
  const worse = fake('anthropic', (r2) => Promise.resolve(r2.tier === 'fast' ? 0.6 : 0.4));
  assertEquals((await runStageA({ primary: worse, fallback: null }, input)).result.stageA.id_confidence, 0.6);
  const escFails = fake('anthropic', (r2) => (r2.tier === 'fast' ? Promise.resolve(0.6) : Promise.reject(new VisionProviderError('timeout', 'anthropic', 'x'))));
  const kept = await runStageA({ primary: escFails, fallback: null }, input);
  assertEquals([kept.escalated, kept.result.stageA.id_confidence, kept.attempts.map((a) => a.ok)], [true, 0.6, [true, false]]);
});

Deno.test('routing: timeout/5xx/Zod → fallback provider (its own model); 4xx → hard failure', async () => {
  for (const kind of ['timeout', 'http_5xx', 'schema'] as const) {
    const p = fake('anthropic', () => Promise.reject(new VisionProviderError(kind, 'anthropic', 'x')));
    const f = fake('gemini', () => Promise.resolve(0.7));
    const r = await runStageA({ primary: p, fallback: f, fallbackModel: 'g-fast' }, input);
    assertEquals([r.usedFallback, r.result.provider, f.seen[0]!.model, r.escalated], [true, 'gemini', 'g-fast', false]);
  }
  const p4 = fake('anthropic', () => Promise.reject(new VisionProviderError('http_4xx', 'anthropic', 'auth')));
  const f4 = fake('gemini', () => Promise.resolve(0.9));
  await assertRejects(() => runStageA({ primary: p4, fallback: f4 }, input), StageAFailedError);
  assertEquals(f4.seen.length, 0);
  const both = fake('gemini', () => Promise.reject(new VisionProviderError('http_5xx', 'gemini', 'down')));
  const e = await assertRejects(
    () => runStageA({ primary: fake('anthropic', () => Promise.reject(new VisionProviderError('timeout', 'anthropic', 'slow'))), fallback: both }, input),
    StageAFailedError,
  );
  assertEquals(e.attempts.length, 2);
  await assertRejects(() => runStageA({ primary: fake('anthropic', () => Promise.reject(new VisionProviderError('timeout', 'anthropic', 'x'))), fallback: null }, input), StageAFailedError);
});

Deno.test('mock scenarios: stage_a_failure is a fallback-eligible 5xx; low_confidence escalates', async () => {
  const failing = new MockVisionAdapter({ latencyMs: 0, defaultScenario: 'stage_a_failure' });
  await assertRejects(() => runStageA({ primary: failing, fallback: null }, input), StageAFailedError);
  const low = new MockVisionAdapter({ latencyMs: 0, defaultScenario: 'default' });
  const r = await runStageA({ primary: low, fallback: null }, { ...input, devScenario: 'low_confidence' });
  assertEquals([r.escalated, r.result.stageA.id_confidence, low.calls.map((c) => c.tier)], [true, 0.74, ['fast', 'escalation']]);
});

Deno.test('anthropic: thinking is turned off per model family (4 s Stage A deadline)', () => {
  assertEquals(thinkingParams('claude-haiku-5-5'), { thinking: { type: 'disabled' } });
  assertEquals(thinkingParams('claude-sonnet-5-5'), { thinking: { type: 'between_tools' } });
  assertEquals(thinkingParams('claude-opus-5-5'), { effort: 'low' });
  assertEquals(thinkingParams('claude-fable-5-2'), { effort: 'low' });
  assertEquals(thinkingParams('claude-haiku-4-5'), {});
});

Deno.test('anthropic: request carries the thinking setting and effort inside output_config', async () => {
  const calls: Record<string, unknown>[] = [];
  const f = (_u: string | URL | Request, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    return Promise.resolve(anthropicMsg(JSON.stringify(mockStageA('default', DHASHES[0]!, 'fast'))));
  };
  const mk = (fast: string) => new AnthropicVisionAdapter({ apiKey: 'k', fastModel: fast, escalationModel: fast, fetch: f });
  await mk('claude-sonnet-5-5').identify(req(DHASHES[0]!, { tier: 'escalation' }));
  await mk('claude-opus-5-5').identify(req(DHASHES[0]!));
  assertEquals(calls[0]!.thinking, { type: 'between_tools' });
  assertEquals((calls[1]!.output_config as { effort?: string }).effort, 'low');
  assertEquals(calls[1]!.thinking, undefined);
  assertEquals(((calls[1]!.output_config as { format: { type: string } }).format).type, 'json_schema');
});

Deno.test('AI_QUESTIONS: every provider gets the questions prompt + schema only when asked', async () => {
  for (const questionMode of ['driver', 'ai', 'none'] as const) {
    const bodies: string[] = [];
    const fetchStub = ((_u: unknown, init?: RequestInit) => (bodies.push(String(init?.body)), Promise.reject(new Error('stop')))) as typeof fetch;
    const cfg = { apiKey: 'k', fastModel: 'claude-haiku-5-5', escalationModel: 'claude-sonnet-5-5', fetch: fetchStub };
    for (const Adapter of [AnthropicVisionAdapter, GeminiVisionAdapter, OpenAIVisionAdapter]) {
      await new Adapter(cfg).identify({ images: [{ slot: 'front', mimeType: 'image/webp', base64: 'AA==' }], locale: 'en', tier: 'fast', timeoutMs: 1000, questionMode }).catch(() => {});
    }
    assertEquals(bodies.length, 3);
    for (const b of bodies) assertEquals([b.includes('much_higher'), b.includes('missing_price_driver')], [questionMode === 'ai', questionMode === 'driver']);
  }
});
