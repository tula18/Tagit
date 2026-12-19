/**
 * Stage A routing (spec §7.1 Gate 2 + §7.5 rules):
 *   1. AI_VISION_FAST_MODEL on Photo 1 only.
 *   2. id_confidence < 0.85 → AI_VISION_ESCALATION_MODEL (same provider) with up to 3 photos. If the
 *      escalation call itself fails, the valid fast result is kept (never turn a success into a failure).
 *   3. timeout / 5xx / Zod failure → AI_VISION_FALLBACK_PROVIDER (its fast model), when configured.
 *   4. Anything else → StageAFailedError: the scan is marked failed and never counted (auto-refund).
 */
import { VisionProviderError } from '../providers/real/vision/common.ts';
import type { VisionProviderAdapter, VisionRequest, VisionResult } from '../providers/types.ts';

export const ESCALATION_THRESHOLD = 0.85;
/**
 * Per-attempt model deadline. The spec said 4 s; measured on staging (2026-12-19) Claude Haiku 5.5 needs
 * 3.5–4.6 s for one photo (≈900 structured output tokens), so 4 s failed most real scans. Raised to 8 s by
 * owner decision (ASSUMPTIONS.md). Vendor comps keep their own 4 s timeouts.
 */
export const STAGE_A_TIMEOUT_MS = 8000;

export interface StageAAttempt {
  provider: string;
  model: string;
  tier: 'fast' | 'escalation';
  ok: boolean;
  error?: string;
  ms: number;
}

export interface StageARun {
  result: VisionResult;
  escalated: boolean;
  usedFallback: boolean;
  attempts: StageAAttempt[];
}

export class StageAFailedError extends Error {
  constructor(readonly attempts: StageAAttempt[]) {
    super(`Stage A failed after ${attempts.length} attempt(s): ${attempts.map((a) => a.error).join(' | ')}`);
    this.name = 'StageAFailedError';
  }
}

export interface StageAPipeline {
  primary: VisionProviderAdapter;
  fallback: VisionProviderAdapter | null;
  /** Model override for the fallback provider (AI_VISION_FALLBACK_MODEL); its own fast model otherwise. */
  fallbackModel?: string;
}

export type StageAInput = Omit<VisionRequest, 'tier' | 'timeoutMs' | 'model'>;

async function attempt(
  adapter: VisionProviderAdapter,
  req: VisionRequest,
  log: StageAAttempt[],
): Promise<VisionResult> {
  const started = Date.now();
  try {
    const r = await adapter.identify(req);
    log.push({ provider: r.provider, model: r.model, tier: req.tier, ok: true, ms: Date.now() - started });
    return r;
  } catch (e) {
    log.push({
      provider: adapter.provider,
      model: req.model ?? req.tier,
      tier: req.tier,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      ms: Date.now() - started,
    });
    throw e;
  }
}

const eligible = (e: unknown) => e instanceof VisionProviderError && e.fallbackEligible;

export async function runStageA(p: StageAPipeline, input: StageAInput, timeoutMs = STAGE_A_TIMEOUT_MS): Promise<StageARun> {
  const log: StageAAttempt[] = [];
  let fast: VisionResult;
  let usedFallback = false;
  try {
    fast = await attempt(p.primary, { ...input, tier: 'fast', timeoutMs }, log);
  } catch (e) {
    if (!p.fallback || !eligible(e)) throw new StageAFailedError(log);
    try {
      fast = await attempt(p.fallback, { ...input, tier: 'fast', timeoutMs, ...(p.fallbackModel ? { model: p.fallbackModel } : {}) }, log);
      usedFallback = true;
    } catch {
      throw new StageAFailedError(log);
    }
  }

  if (fast.stageA.id_confidence >= ESCALATION_THRESHOLD || usedFallback) {
    return { result: fast, escalated: false, usedFallback, attempts: log };
  }
  try {
    const esc = await attempt(p.primary, { ...input, tier: 'escalation', timeoutMs }, log);
    // Keep whichever is more confident (escalation sees more photos, but never downgrade identity).
    const best = esc.stageA.id_confidence >= fast.stageA.id_confidence ? esc : fast;
    return { result: best, escalated: true, usedFallback, attempts: log };
  } catch {
    return { result: fast, escalated: true, usedFallback, attempts: log };
  }
}
