/**
 * GREAT DEAL / LIVE-VERIFIED eligibility (spec §9.2 "Cross-Checks & Badge Eligibility", §7.4 step 5).
 * Returns every failed rule so moderation/telemetry can explain a missing badge.
 */
import type { StageASignals } from './types.ts';

export const HIGH_CLONE_CLASSES = ['earbuds_apple', 'watch_luxury', 'sneakers_hype', 'bag_designer', 'dyson_hair'] as const;
export type HighCloneClass = (typeof HIGH_CLONE_CLASSES)[number];

const LUXURY_WATCH = /\b(rolex|omega|patek|audemars|cartier|breitling|tag heuer|hublot|iwc|panerai|tudor)\b/;
const DESIGNER_BAG = /\b(louis vuitton|lv|chanel|herm[eè]s|gucci|prada|dior|fendi|balenciaga|bottega|celine|goyard)\b/;
const HYPE_SNEAKER = /\b(jordan|yeezy|dunk|travis|off[- ]white|sacai|fear of god)\b/;

/** Classifies items whose category is dominated by counterfeits (never eligible for GREAT DEAL). */
export function highCloneClass(s: Pick<StageASignals, 'brand' | 'model' | 'category'>): HighCloneClass | null {
  const brand = (s.brand ?? '').toLowerCase();
  const text = `${brand} ${(s.model ?? '').toLowerCase()}`;
  if (brand === 'apple' && /airpods/.test(text)) return 'earbuds_apple';
  if (brand === 'dyson' && /(supersonic|airwrap|corrale|hair)/.test(text)) return 'dyson_hair';
  if (LUXURY_WATCH.test(text)) return 'watch_luxury';
  if (DESIGNER_BAG.test(text)) return 'bag_designer';
  if (s.category === 'sneakers_fashion' && HYPE_SNEAKER.test(text)) return 'sneakers_hype';
  return null;
}

export interface Provenance {
  source: 'camera' | 'gallery';
  /** Server-issued capture token was presented and verified. */
  captureTokenValid: boolean;
  /** Seconds between capture and upload. */
  secondsSinceCapture: number;
}

export interface BadgeInput {
  stageA: StageASignals;
  provenance: Provenance;
  compsN: number;
  iqrRatio: number;
  /** Barcode GTIN brand disagreed with the visual brand. */
  identityConflict: boolean;
  /** Titles of the Lens top-5 visual matches, when a Lens call was made. */
  lensTopTitles?: readonly string[];
}

export type BadgeRule =
  | 'unsafe'
  | 'not_sellable'
  | 'prompt_injection'
  | 'screen_or_stock_photo'
  | 'low_authenticity'
  | 'photos_mismatch'
  | 'label_mismatch'
  | 'identity_conflict'
  | 'not_camera'
  | 'capture_token'
  | 'stale_capture'
  | 'few_comps'
  | 'high_variance'
  | 'bundle'
  | 'lens_brand'
  | 'high_clone';

/** Camera provenance window: upload within 10 minutes of capture (§9.2). */
export const CAPTURE_WINDOW_S = 600;

export function badgeEligibility(input: BadgeInput): { eligible: boolean; failed: BadgeRule[] } {
  const { stageA: a, provenance: p } = input;
  const failed: BadgeRule[] = [];
  const check = (ok: boolean, rule: BadgeRule) => {
    if (!ok) failed.push(rule);
  };
  check(a.safety_ok, 'unsafe');
  check(a.is_sellable_item, 'not_sellable');
  check(!a.prompt_injection_detected, 'prompt_injection');
  check(!a.is_screen_or_stock_photo, 'screen_or_stock_photo');
  check(a.photo_authenticity_confidence >= 0.75, 'low_authenticity');
  check(a.photos_match_same_item, 'photos_mismatch');
  check(a.label_matches_visual_model !== 'no', 'label_mismatch');
  check(!input.identityConflict, 'identity_conflict');
  check(p.source === 'camera', 'not_camera');
  check(p.captureTokenValid, 'capture_token');
  check(p.secondsSinceCapture >= 0 && p.secondsSinceCapture <= CAPTURE_WINDOW_S, 'stale_capture');
  check(input.compsN >= 5, 'few_comps');
  check(input.iqrRatio <= 0.6, 'high_variance');
  check(!a.is_bundle, 'bundle');
  if (input.lensTopTitles && a.brand) {
    const brand = a.brand.toLowerCase();
    const hits = input.lensTopTitles.slice(0, 5).filter((t) => t.toLowerCase().includes(brand)).length;
    check(hits >= 2, 'lens_brand');
  }
  check(highCloneClass(a) === null, 'high_clone');
  return { eligible: failed.length === 0, failed };
}

/** Convenience boolean (`badgeEligible()` in the spec). */
export function badgeEligible(input: BadgeInput): boolean {
  return badgeEligibility(input).eligible;
}
