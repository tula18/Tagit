/** Condition ceiling (spec §7.4 step 4): the user may claim worse than the photos show — never better. */
import type { Condition, StageASignals } from './types.ts';

export const CONDITION_RANK: Record<Condition, number> = { poor: 0, fair: 1, good: 2, like_new: 3 };

/** Highest price multiplier a condition may carry (the ceiling applied to the user's answers). */
export const CONDITION_MULTIPLIER_CAP: Record<Condition, number> = {
  like_new: Number.POSITIVE_INFINITY,
  good: 1.0,
  fair: 0.8,
  poor: 0.35,
};

/** Forced multiplier for for-parts items (§7.4 step 5). */
export const FOR_PARTS_MULTIPLIER = 0.35;

const worse = (a: Condition, b: Condition): Condition => (CONDITION_RANK[a] <= CONDITION_RANK[b] ? a : b);

type Signals = Pick<
  StageASignals,
  'max_visual_condition' | 'visible_defects' | 'prompt_injection_detected' | 'photo_authenticity_confidence' | 'is_for_parts_only'
>;

export function effectiveCondition(claimed: Condition, s: Signals): Condition {
  let c = worse(claimed, s.max_visual_condition);
  if (s.is_for_parts_only) return 'poor';
  if (s.visible_defects.some((d) => d.type === 'cracked_screen' || d.type === 'broken_part')) return 'poor';
  if (s.visible_defects.some((d) => d.severity === 'major')) c = worse(c, 'fair');
  if (s.prompt_injection_detected || s.photo_authenticity_confidence < 0.6) c = worse(c, 'good');
  return c;
}

/**
 * Maps the product of the user's condition-type answer multipliers to the condition they claimed.
 * Thresholds sit between the template multipliers (×1.08–1.18 like-new, ×1.0 good, ×0.72–0.84 fair, ≤×0.48 parts).
 */
export function claimedConditionFromMultiplier(m: number): Condition {
  if (m >= 1.05) return 'like_new';
  if (m >= 0.9) return 'good';
  if (m >= 0.5) return 'fair';
  return 'poor';
}
