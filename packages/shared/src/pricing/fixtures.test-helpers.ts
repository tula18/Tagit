/** Shared test fixtures (not a test file itself; excluded from coverage). */
import type { AnswerAdjustment, Comp, StageASignals, ValuationInput } from './types.ts';

export const NOW = Date.parse('2026-12-18T12:00:00Z');
export const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

export function stageA(over: Partial<StageASignals> = {}): StageASignals {
  return {
    brand: 'Sony',
    model: 'WH-1000XM5',
    variant: null,
    canonical_key: 'audio|sony|wh-1000xm5|',
    category: 'audio',
    id_confidence: 0.95,
    top_3_alternates: [
      { label: 'Sony WH-1000XM5', confidence: 0.95 },
      { label: 'Sony WH-1000XM4', confidence: 0.4 },
    ],
    is_sellable_item: true,
    safety_ok: true,
    is_screen_or_stock_photo: false,
    photo_authenticity_confidence: 0.95,
    photos_match_same_item: true,
    label_matches_visual_model: 'yes',
    max_visual_condition: 'like_new',
    visible_defects: [],
    prompt_injection_detected: false,
    is_bundle: false,
    is_empty_box_or_accessory_only: false,
    is_for_parts_only: false,
    ...over,
  };
}

export const neutralAnswers = (over: Partial<AnswerAdjustment> = {}): AnswerAdjustment => ({
  multiplier: 1,
  delta: { ILS: 0, USD: 0 },
  labels: { en: ['Works great', 'Light wear', 'Case + Item'], he: ['עובד מצוין', 'בלאי קל', 'נרתיק + הפריט'] },
  partsOrEmptyBox: false,
  ...over,
});

export function sold(price: number, days = 5, over: Partial<Comp> = {}): Comp {
  return { kind: 'sold', title: 'Sony WH-1000XM5 Wireless Headphones', price, shipping: 0, currency: 'ILS', observedAt: daysAgo(days), ...over };
}

export function input(over: Partial<ValuationInput> = {}): ValuationInput {
  return {
    comps: [900, 950, 1000, 1000, 1050, 1100, 1150, 1200].map((p, i) => sold(p, i + 1)),
    stageA: stageA(),
    answers: neutralAnswers(),
    region: 'IL',
    currency: 'ILS',
    ilsPerUsd: 3.7,
    nowMs: NOW,
    ...over,
  };
}
