/**
 * Deterministic Stage B pricing engine (spec §7.4). 100% pure TypeScript, $0 per scan:
 * identical inputs (incl. injected `nowMs` and FX) always produce identical prices.
 */
import { CONDITION_MULTIPLIER_CAP, FOR_PARTS_MULTIPLIER, claimedConditionFromMultiplier, effectiveCondition } from './effectiveCondition.ts';
import { newPriceEstimate, onePerShop } from './newPrice.ts';
import { isRelevantTitle } from './relevance.ts';
import { type Weighted, quantile, trimOutliers, weightedQuantile } from './stats.ts';
import type { Comp, CompKind, Currency, Valuation, ValuationInput } from './types.ts';

export const RECENCY_HALF_LIFE_DAYS = 45;
export const KIND_WEIGHT: Record<Exclude<CompKind, 'new_retail'>, number> = { tagit_sold: 1.3, sold: 1.0, active_used: 0.55 };
/** Asking prices sell lower than they list: active listings are scaled to an expected sold price. */
export const ACTIVE_TO_SOLD_RATIO = 0.85;
export const DEFAULT_MARKET_FACTOR = 1.15;
export const RETAIL_CEILING = 0.92;
/** Fewer shops than this set no ceiling: one accessory taken for the item would sink the price (owner decision 2026-12-23). */
export const MIN_CEILING_SHOPS = 3;
export const TOP_DOLLAR_MAX = 1.35;
export const EMPTY_BOX_CAP = 0.15;
export const MIN_COMPS = 3;
/** Used listings and the new price point to prices this many times apart: shown as limited data. */
export const DISAGREE_RATIO = 2;
export const DISAGREE_MAX_CONFIDENCE = 45;
const DAY_MS = 86_400_000;

/** Rounding (§7.4 step 7): ILS to ₪50 when ≥ 1000 else ₪10; USD to $5. Never rounds a positive price to 0. */
export function roundPrice(value: number, currency: Currency): number {
  const step = currency === 'USD' ? 5 : value >= 1000 ? 50 : 10;
  return Math.max(step, Math.round(value / step) * step);
}

export function toCurrency(amount: number, from: Currency, to: Currency, ilsPerUsd: number): number {
  if (from === to) return amount;
  return from === 'USD' ? amount * ilsPerUsd : amount / ilsPerUsd;
}

interface Point extends Weighted {
  kind: Exclude<CompKind, 'new_retail'>;
}

/** Step 2: normalise to target currency, Israel calibration, recency + kind weight. */
function toPoint(c: Comp, input: ValuationInput): Point {
  const kind = c.kind as Point['kind'];
  let value = toCurrency(c.price + 0.5 * c.shipping, c.currency, input.currency, input.ilsPerUsd);
  if (kind === 'active_used') value *= ACTIVE_TO_SOLD_RATIO;
  if (input.region === 'IL' && c.currency === 'USD' && kind !== 'tagit_sold') {
    value *= input.marketFactor ?? DEFAULT_MARKET_FACTOR;
  }
  const seen = Date.parse(c.observedAt);
  // No readable date: counts half, like a listing one half-life old.
  const daysOld = Number.isNaN(seen) ? RECENCY_HALF_LIFE_DAYS : Math.max(0, (input.nowMs - seen) / DAY_MS);
  const weight = KIND_WEIGHT[kind] * 0.5 ** (daysOld / RECENCY_HALF_LIFE_DAYS);
  return { value, weight, kind };
}

/** Demand 0–100 from 30-day sold velocity: saturating curve, 8 sales ≈ 63, 24+ ≈ 95+. */
export function demandScore(soldLast30d: number): number {
  return Math.round(100 * (1 - Math.exp(-Math.max(0, soldLast30d) / 8)));
}

function confidenceScore(n: number, iqrRatio: number, soldShare: number, idConfidence: number): number {
  const sample = Math.min(1, n / 12);
  const spread = Math.max(0, 1 - iqrRatio / 0.8);
  const raw = 100 * (0.35 * sample + 0.25 * spread + 0.2 * soldShare + 0.2 * idConfidence);
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export function computeValuation(input: ValuationInput): Valuation {
  const { stageA: a, answers, currency } = input;

  // Step 1 — relevance. new_retail comps only anchor the retail ceiling.
  const relevant = input.comps.filter((c) => isRelevantTitle(c.title, a.canonical_key, answers.partsOrEmptyBox));
  const used = relevant.filter((c) => c.kind !== 'new_retail');
  const retail = relevant.filter((c) => c.kind === 'new_retail');

  // Steps 2–3 — normalise, weight, trim.
  const points = trimOutliers(used.map((c) => toPoint(c, input)));
  const n = points.length;

  // Second estimate, Israel only: today's new price × the share a used item keeps.
  const newPrices = retail.map((c) => toCurrency(c.price + 0.5 * c.shipping, c.currency, currency, input.ilsPerUsd));
  const shops = onePerShop(retail.map((c, i) => ({ source: c.source, price: newPrices[i]! })));
  const fromNew = input.useNewPrice && input.region === 'IL' ? newPriceEstimate(shops, a.canonical_key, a.category) : null;

  // Step 4 — condition ceiling + answer multipliers / flat deltas.
  const claimed = claimedConditionFromMultiplier(answers.multiplier);
  const condition = effectiveCondition(claimed, a);
  const multiplier = a.is_for_parts_only
    ? FOR_PARTS_MULTIPLIER
    : Math.min(answers.multiplier, CONDITION_MULTIPLIER_CAP[condition]);
  const spec = a.is_for_parts_only ? 1 : (answers.specMultiplier ?? 1);
  const delta = a.is_for_parts_only ? 0 : answers.delta[currency];

  const top = a.top_3_alternates;
  const needsModelConfirmation = top.length >= 2 && top[0]!.confidence - top[1]!.confidence < 0.2;

  const flags = {
    emptyBox: a.is_empty_box_or_accessory_only,
    bundle: a.is_bundle,
    forParts: a.is_for_parts_only,
    limitedData: n < MIN_COMPS,
    needsModelConfirmation,
    retailCapped: false,
  };

  const eta = { quickSale: 'quickSale', fairPrice: 'fairPrice', topDollar: 'topDollar' } as const;
  if (n === 0 && !fromNew) {
    return {
      status: 'insufficient_comps',
      currency,
      quickSale: 0,
      fairPrice: 0,
      topDollar: 0,
      eta,
      demandScore: demandScore(input.soldLast30d ?? 0),
      confidence: 0,
      effectiveCondition: condition,
      conditionMultiplier: multiplier,
      n,
      iqrRatio: 0,
      proof: 'limited',
      flags,
    };
  }

  let med = n > 0 ? weightedQuantile(points, 0.5) : fromNew!.value;
  let p25 = n > 0 ? weightedQuantile(points, 0.25) : 0;
  let p75 = n > 0 ? weightedQuantile(points, 0.75) : 0;
  if (n < MIN_COMPS) {
    // §7.4 step 8: fewer than 3 comps → wider category ballpark around the median.
    p25 = med * 0.75;
    p75 = med * 1.3;
  }
  const iqrRatio = med > 0 ? (p75 - p25) / med : 0;
  let maxConfidence = 100;
  if (fromNew && n > 0 && med > 0) {
    // Weighted geometric mean of both estimates; the spread of the used listings is kept. Real Tagit sales take over as they grow.
    const usedWeight = Math.min(1, n / 8) / (1 + iqrRatio);
    const sales = Math.min(1, points.filter((p) => p.kind === 'tagit_sold').length / 10);
    const newWeight = fromNew.weight * (1 - sales);
    const gap = fromNew.value / med;
    const shift = gap ** (newWeight / (usedWeight + newWeight));
    [p25, med, p75] = [p25 * shift, med * shift, p75 * shift];
    if (newWeight > 0 && Math.max(gap, 1 / gap) > DISAGREE_RATIO) {
      flags.limitedData = true;
      maxConfidence = DISAGREE_MAX_CONFIDENCE;
    }
  }

  const apply = (q: number) => Math.max(0, q * multiplier * spec + delta);
  let quick = apply(p25);
  let fair = apply(med);
  let topD = Math.min(apply(p75), fair * TOP_DOLLAR_MAX);

  // Step 5 — empty box / accessory-only cap.
  if (a.is_empty_box_or_accessory_only) {
    const cap = EMPTY_BOX_CAP * med;
    quick = Math.min(quick, cap);
    fair = Math.min(fair, cap);
    topD = Math.min(topD, cap);
  }

  // Step 6 — retail ceiling: p75 ≤ 0.92 × new retail (p25 of new-retail comps), from 3 shops up.
  if (shops.length >= MIN_CEILING_SHOPS) {
    const newRetail = quantile(newPrices, 0.25);
    const ceiling = RETAIL_CEILING * newRetail;
    if (topD > ceiling) {
      flags.retailCapped = true;
      topD = ceiling;
      fair = Math.min(fair, ceiling);
      quick = Math.min(quick, ceiling);
    }
  }

  // Step 7 — rounding; keep the tiers monotonic after rounding.
  const quickSale = roundPrice(quick, currency);
  const fairPrice = Math.max(quickSale, roundPrice(fair, currency));
  const topDollar = Math.max(fairPrice, roundPrice(topD, currency));

  const soldWeight = points.filter((p) => p.kind !== 'active_used').reduce((s, p) => s + p.weight, 0);
  const totalWeight = points.reduce((s, p) => s + p.weight, 0);
  const soldShare = totalWeight > 0 ? soldWeight / totalWeight : 0;

  return {
    status: 'ok',
    currency,
    quickSale,
    fairPrice,
    topDollar,
    eta,
    demandScore: demandScore(input.soldLast30d ?? 0),
    confidence: Math.min(maxConfidence, confidenceScore(n, iqrRatio, soldShare, a.id_confidence)),
    effectiveCondition: condition,
    conditionMultiplier: multiplier,
    n,
    ...(fromNew ? { newPrices: fromNew.n } : {}),
    iqrRatio,
    proof: n < MIN_COMPS ? 'limited' : soldShare >= 0.5 ? 'sold' : 'active',
    flags,
  };
}
