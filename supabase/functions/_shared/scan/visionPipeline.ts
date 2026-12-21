/**
 * Stage A routing (spec §7.1 Gate 2 + §7.5 rules):
 *   1. AI_VISION_FAST_MODEL on Photo 1 only.
 *   2. id_confidence < 0.85 → AI_VISION_ESCALATION_MODEL (same provider) with up to 3 photos. If the
 *      escalation call itself fails, the valid fast result is kept (never turn a success into a failure).
 *   3. timeout / 5xx / Zod failure → AI_VISION_FALLBACK_PROVIDER (its fast model), when configured.
 *   4. Anything else → StageAFailedError: the scan is marked failed and never counted (auto-refund).
 */
import type { StageA } from '@tagit/shared/schemas/stageA.ts';
import { sameIdentity } from '@tagit/shared/templates/aiQuestions.ts';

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
  /** Called when the fast model was unsure and the slower escalation model is about to run. */
  onEscalate?: () => void;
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

/**
 * AI_QUESTIONS=on: only the fast model writes the questions. They fit the escalated identity when it is the same
 * kind of item, except a version question, which was about the fast model's own guess.
 */
function carriedQuestions(fast: StageA, esc: StageA): StageA['questions'] {
  if (fast.category !== esc.category) return null;
  if (fast.questions?.some((q) => q.kind === 'version') && !sameIdentity(fast.canonical_key, esc.canonical_key)) return null;
  return fast.questions;
}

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
  p.onEscalate?.();
  try {
    const ai = input.questionMode === 'ai';
    const esc = await attempt(p.primary, { ...input, ...(ai ? { questionMode: 'none' as const } : {}), tier: 'escalation', timeoutMs }, log);
    // Keep whichever is more confident (escalation sees more photos, but never downgrade identity).
    let best = esc.stageA.id_confidence >= fast.stageA.id_confidence ? esc : fast;
    if (ai && best === esc) best = { ...esc, stageA: { ...esc.stageA, questions: carriedQuestions(fast.stageA, esc.stageA) } };
    return { result: best, escalated: true, usedFallback, attempts: log };
  } catch {
    return { result: fast, escalated: true, usedFallback, attempts: log };
  }
}

/**
 * A known front photo came back with a new detail or label photo: the escalation model looks at all photos.
 * Null = keep the earlier answer (the call failed, the photos show different items, or it is less sure than before).
 */
export async function runRelook(p: StageAPipeline, input: StageAInput, before: StageA, timeoutMs = STAGE_A_TIMEOUT_MS): Promise<StageARun | null> {
  const log: StageAAttempt[] = [];
  const ai = input.questionMode === 'ai';
  try {
    const r = await attempt(p.primary, { ...input, ...(ai ? { questionMode: 'none' as const } : {}), tier: 'escalation', timeoutMs }, log);
    const a = r.stageA;
    if (!a.photos_match_same_item || (a.id_confidence < before.id_confidence && a.id_confidence < ESCALATION_THRESHOLD)) return null;
    const result = ai ? { ...r, stageA: { ...a, questions: carriedQuestions(before, a) } } : r;
    return { result, escalated: true, usedFallback: false, attempts: log };
  } catch {
    return null;
  }
}
