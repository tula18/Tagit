/**
 * Stage B input/output contracts (spec §7.4). Pure data — no runtime deps.
 * `StageASignals` is the subset of the Stage A contract (§7.2) that pricing consumes;
 * the full Zod contract lands in packages/shared/src/schemas/stageA.ts in Phase 3.
 */

export type Currency = 'ILS' | 'USD';
export type Region = 'IL' | 'US';
export type Condition = 'like_new' | 'good' | 'fair' | 'poor';

export const CATEGORIES = [
  'phones',
  'computers',
  'audio',
  'gaming',
  'appliances',
  'sneakers_fashion',
  'bikes_sports',
  'furniture',
  'general',
] as const;
export type Category = (typeof CATEGORIES)[number];

export type CompKind = 'tagit_sold' | 'sold' | 'active_used' | 'new_retail';

export interface Comp {
  kind: CompKind;
  title: string;
  price: number;
  shipping: number;
  currency: Currency;
  /** ISO date the comp sold / was observed. */
  observedAt: string;
  source?: string;
  url?: string | null;
}

export type DefectType = 'cracked_screen' | 'broken_part' | 'scratch' | 'dent' | 'stain' | 'missing_part' | 'wear' | 'other';
export type DefectSeverity = 'minor' | 'moderate' | 'major';

export interface StageASignals {
  brand: string | null;
  model: string | null;
  variant?: string | null;
  canonical_key: string;
  category: Category;
  id_confidence: number;
  top_3_alternates: { label: string; confidence: number }[];
  is_sellable_item: boolean;
  safety_ok: boolean;
  is_screen_or_stock_photo: boolean;
  photo_authenticity_confidence: number;
  photos_match_same_item: boolean;
  label_matches_visual_model: 'yes' | 'no' | 'no_label';
  max_visual_condition: Condition;
  visible_defects: { type: DefectType | string; severity: DefectSeverity }[];
  prompt_injection_detected: boolean;
  is_bundle: boolean;
  is_empty_box_or_accessory_only: boolean;
  is_for_parts_only: boolean;
}

/** A resolved answer set from the 3-tap sheet (see templates/questions.ts → resolveAnswers). */
export interface AnswerAdjustment {
  /** Product of every multiplier-type answer (condition-type multipliers). */
  multiplier: number;
  /**
   * Multiplier of the AI `version` answer (absent = 1). It describes the model, not its condition, so it is
   * kept out of the claimed condition and of the photo-based condition ceiling.
   */
  specMultiplier?: number;
  /** Sum of flat deltas, per currency (e.g. Disc Edition +₪180 / +$50). */
  delta: Record<Currency, number>;
  /** Human labels of the chosen answers, in slot order (for "Adjusted for:" + listing copy). */
  labels: { en: string[]; he: string[] };
  /** User explicitly chose a for-parts / empty-box style answer (disables the relevance exclusion). */
  partsOrEmptyBox: boolean;
}

export type TierKey = 'quickSale' | 'fairPrice' | 'topDollar';

export interface ValuationInput {
  comps: Comp[];
  stageA: StageASignals;
  answers: AnswerAdjustment;
  region: Region;
  currency: Currency;
  /** ILS per 1 USD (daily FX table). */
  ilsPerUsd: number;
  /** Evaluation time (ms since epoch) — injected so results are deterministic. */
  nowMs: number;
  /** Israel calibration factor for imported (USD, non-Tagit) comps in IL; default 1.15. */
  marketFactor?: number;
  /** Israel only: also use today's new price in Israel (newPrice.ts). Absent / false = spec §7.4 as written. */
  useNewPrice?: boolean;
  /** Count of Tagit Market sales of this canonical_key in the last 30 days (demand). */
  soldLast30d?: number;
}

export interface ValuationFlags {
  emptyBox: boolean;
  bundle: boolean;
  forParts: boolean;
  limitedData: boolean;
  needsModelConfirmation: boolean;
  retailCapped: boolean;
}

export interface Valuation {
  status: 'ok' | 'insufficient_comps';
  currency: Currency;
  quickSale: number;
  fairPrice: number;
  topDollar: number;
  eta: Record<TierKey, 'quickSale' | 'fairPrice' | 'topDollar'>;
  demandScore: number;
  confidence: number;
  effectiveCondition: Condition;
  conditionMultiplier: number;
  /** Comps kept after relevance filter + outlier trim (excludes new_retail). */
  n: number;
  /** New prices in Israel that went into the estimate; absent = none did. */
  newPrices?: number;
  iqrRatio: number;
  proof: 'sold' | 'active' | 'limited';
  flags: ValuationFlags;
}
