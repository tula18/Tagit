/**
 * MockVisionAdapter + MockCompsAdapter (APP_ENV=dev, AI_VISION_PROVIDER=mock): zero network,
 * deterministic fixtures, simulated latency (DEV_MOCK_LATENCY_MS, default ~250ms). The scenario comes
 * from the request (Dev Menu header, dev only) or DEV_MOCK_SCENARIO. Output passes through the same
 * Zod contract as real providers, so validation/escalation/fallback/refund logic is exercised for real.
 */
import { validateStageA } from '@tagit/shared/schemas/stageA.ts';

import type { CompsProviderAdapter, CompsQuery, CompsResult, VisionProviderAdapter, VisionRequest, VisionResult } from '../types.ts';
import { VisionProviderError } from '../real/vision/common.ts';
import { type DevScenario, isDevScenario, mockComps, mockStageA, PS5_QUESTIONS } from './fixtures.ts';

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export interface MockConfig {
  latencyMs: number;
  defaultScenario: DevScenario;
  now?: () => number;
}

export function resolveScenario(requested: string | undefined, fallback: DevScenario): DevScenario {
  return isDevScenario(requested) ? requested : fallback;
}

export class MockVisionAdapter implements VisionProviderAdapter {
  readonly name = 'MockVisionAdapter';
  readonly isMock = true;
  readonly provider = 'mock' as const;
  /** Calls per tier — lets tests assert the escalation path ran. */
  questions = PS5_QUESTIONS; // tests swap it
  readonly calls: { tier: string; model: string; inline: boolean }[] = [];

  constructor(private readonly cfg: MockConfig) {}

  async identify(req: VisionRequest): Promise<VisionResult> {
    const scenario = resolveScenario(req.devScenario, this.cfg.defaultScenario);
    const model = req.model ?? (req.tier === 'fast' ? 'mock-fast' : 'mock-escalation');
    this.calls.push({ tier: req.tier, model, inline: req.images.every((i) => !!i.base64 && !i.signedUrl) });
    await sleep(Math.min(this.cfg.latencyMs, req.timeoutMs));
    if (scenario === 'stage_a_failure') throw new VisionProviderError('http_5xx', 'mock', 'simulated provider outage (stage_a_failure)', 503);
    const a = mockStageA(scenario, req.dhash, req.tier);
    const v = validateStageA(
      !req.questionMode || req.questionMode === 'driver'
        ? a
        : { ...a, missing_price_driver: null, questions: req.questionMode === 'ai' && a.model?.startsWith('PlayStation 5') ? this.questions : null },
    );
    if (!v.ok) throw new VisionProviderError('schema', 'mock', v.issues.join('; '));
    return { stageA: v.value, provider: 'mock', model, latencyMs: this.cfg.latencyMs, usage: { inputTokens: 0, outputTokens: 0 } };
  }
}

export class MockCompsAdapter implements CompsProviderAdapter {
  readonly name = 'MockCompsAdapter';
  readonly isMock = true;
  calls = 0;

  constructor(private readonly cfg: MockConfig) {}

  async fetchComps(query: CompsQuery): Promise<CompsResult> {
    this.calls++;
    const started = Date.now();
    await sleep(Math.min(this.cfg.latencyMs, query.timeoutMs));
    const comps = mockComps(query.canonicalKey, query.region, query.tier, (this.cfg.now ?? Date.now)());
    const brand = query.canonicalKey.split('|')[1] ?? '';
    return {
      comps,
      lensTitles: query.needsVisualSearch ? comps.slice(0, 5).map((c) => (brand ? `${brand} ${c.title}` : c.title)) : [],
      sources: [{ name: 'mock', ok: true, count: comps.length, ms: Date.now() - started }],
    };
  }
}
