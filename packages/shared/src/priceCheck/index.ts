/**
 * Price Check — no-photo valuation (Stage A skipped, $0 image tokens).
 *
 * The user names an item (catalog suggestion from `item_cache`, or free text), picks a condition and
 * optionally types the seller's asking price. The server runs the same deterministic Stage B engine
 * (`computeValuation`) on cached / adapter comps with *declared* signals instead of vision signals.
 * Everything here is pure: identical inputs → identical outputs, on device and in the Edge Function.
 */
import { z } from 'zod';

import { roundPrice } from '../pricing/computeValuation.ts';
import type { AnswerAdjustment, Category, Currency, Region, StageASignals, Valuation } from '../pricing/types.ts';
import { buildCanonicalKey, normalizeKeyPart } from '../schemas/stageA.ts';

// ---------------------------------------------------------------------------------------------
// Conditions & metering
// ---------------------------------------------------------------------------------------------

export const PRICE_CHECK_CONDITIONS = ['like_new', 'good', 'fair'] as const;
export type PriceCheckCondition = (typeof PRICE_CHECK_CONDITIONS)[number];

/**
 * Condition multipliers, inside the ranges the 3-tap scan templates use (like-new ×1.06–1.18,
 * good ×1.0, fair ×0.72–0.85) and under the CONDITION_MULTIPLIER_CAP ceilings (fair ≤ 0.8).
 */
export const PRICE_CHECK_MULTIPLIER: Record<PriceCheckCondition, number> = { like_new: 1.1, good: 1.0, fair: 0.8 };

export const CONDITION_LABEL: Record<PriceCheckCondition, { en: string; he: string }> = {
  like_new: { en: 'Like New', he: 'כמו חדש' },
  good: { en: 'Good', he: 'טוב' },
  fair: { en: 'Fair', he: 'סביר' },
};

/** Daily metering (ASSUMPTIONS.md): Free 3 distinct items / day, Pro 100 / day fair-use cap. */
export const PRICE_CHECK_LIMITS = { freePerDay: 3, proPerDay: 100 } as const;

export function conditionAnswers(condition: PriceCheckCondition): AnswerAdjustment {
  const label = CONDITION_LABEL[condition];
  return {
    multiplier: PRICE_CHECK_MULTIPLIER[condition],
    delta: { ILS: 0, USD: 0 },
    labels: { en: [label.en], he: [label.he] },
    partsOrEmptyBox: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Item identity (no photos)
// ---------------------------------------------------------------------------------------------

/** Ordered: the first matching rule wins (scooters before phone brands, consoles before "pro"). */
const CATEGORY_RULES: [Category, RegExp][] = [
  ['bikes_sports', /\b(bike|bicycle|e-?bike|scooter|treadmill|kettlebell|dumbbell|trek|specialized|cannondale|giant|segway|ninebot)\b|אופניים|קורקינט|הליכון/i],
  ['gaming', /\b(ps[345]|playstation|xbox|switch|nintendo|steam\s?deck|quest|dualsense)\b|פלייסטיישן|קונסולה|נינטנדו/i],
  ['audio', /\b(airpods|headphones?|earbuds|wh-?1000\w*|bose|jbl|beats|speaker|sonos|marshall|sennheiser|soundbar)\b|אוזניות|רמקול/i],
  ['phones', /\b(iphone|galaxy\s?[sazf]\d*|pixel|xiaomi|redmi|oneplus|phone)\b|טלפון|אייפון|גלקסי|סמארטפון/i],
  ['computers', /\b(macbook|imac|mac\s?mini|laptop|ipad|tablet|thinkpad|xps|surface|chromebook|monitor|gpu|rtx)\b|מחשב|לפטופ|אייפד|טאבלט|מסך/i],
  ['appliances', /\b(dyson|nespresso|delonghi|de'?longhi|kitchenaid|vacuum|roomba|roborock|thermomix|air\s?fryer|ninja|mixer|blender|microwave|espresso)\b|שואב|מכונת קפה|מקרר|מיקסר|נינג'ה/i],
  ['sneakers_fashion', /\b(nike|adidas|jordan|yeezy|new\s?balance|dunk|sneakers?|gucci|louis\s?vuitton|prada|handbag|jacket)\b|נעלי|נעליים|תיק|מעיל/i],
  ['furniture', /\b(ikea|sofa|couch|table|chair|desk|kallax|wardrobe|dresser|bed|shelf)\b|ספה|שולחן|כיסא|ארון|מיטה|מדף/i],
];

export function guessCategory(text: string): Category {
  return CATEGORY_RULES.find(([, re]) => re.test(text))?.[0] ?? 'general';
}

/** Free-text identity: brand unknown, the typed name is the model (relevance runs on the whole name). */
export function freeTextKey(text: string): { key: string; category: Category } {
  const category = guessCategory(text);
  return { key: buildCanonicalKey(category, null, text, null), category };
}

const WORD_CASE: Record<string, string> = {
  iphone: 'iPhone',
  ipad: 'iPad',
  imac: 'iMac',
  macbook: 'MacBook',
  airpods: 'AirPods',
  playstation: 'PlayStation',
  xbox: 'Xbox',
  oled: 'OLED',
  ikea: 'IKEA',
  jbl: 'JBL',
  wh: 'WH',
  se: 'SE',
};

const titleWord = (w: string) => WORD_CASE[w] ?? (/\d/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1));

/** Display name for a cache key with no stored title: "phones|apple|iphone 14 pro|" → "Apple iPhone 14 Pro". */
export function titleFromKey(key: string): string {
  const [, brand = '', model = '', variant = ''] = key.split('|');
  const words = [brand, model, variant].join(' ').split(/\s+/).filter(Boolean);
  // "apple|apple watch" → don't repeat the brand.
  const deduped = words.filter((w, i) => !(i === 1 && w === words[0]));
  return deduped.map(titleWord).join(' ');
}

export const titleKey = (text: string) => normalizeKeyPart(text);

/**
 * Declared Stage A signals: no photo, so nothing caps the condition (the user's chip is taken as-is,
 * still bounded by CONDITION_MULTIPLIER_CAP) and there is no authenticity / defect evidence.
 */
export function declaredSignals(i: { key: string; category: Category; title: string; catalogMatch: boolean }): StageASignals {
  const [, brand = '', model = '', variant = ''] = i.key.split('|');
  return {
    brand: brand || null,
    model: model || i.title,
    variant: variant || null,
    canonical_key: i.key,
    category: i.category,
    // A catalog pick is a known identity; free text is the user's word only (feeds Stage B confidence).
    id_confidence: i.catalogMatch ? 0.9 : 0.6,
    top_3_alternates: [{ label: i.title, confidence: i.catalogMatch ? 0.9 : 0.6 }],
    is_sellable_item: true,
    safety_ok: true,
    is_screen_or_stock_photo: false,
    photo_authenticity_confidence: 1,
    photos_match_same_item: true,
    label_matches_visual_model: 'no_label',
    max_visual_condition: 'like_new',
    visible_defects: [],
    prompt_injection_detected: false,
    is_bundle: false,
    is_empty_box_or_accessory_only: false,
    is_for_parts_only: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Deal verdict
// ---------------------------------------------------------------------------------------------

export type VerdictKind = 'steal' | 'fair' | 'overpriced';

export interface DealVerdict {
  kind: VerdictKind;
  asking: number;
  currency: Currency;
  /** Fair band the asking price is judged against (inclusive). */
  fairLow: number;
  fairHigh: number;
  /** asking − fairPrice (negative = below fair). */
  diff: number;
  /** |diff| as a % of fairPrice, rounded. */
  diffPct: number;
  /** STEAL: money saved vs. Fair Price, and the resale profit range (resell at Fair Price … Top Dollar). */
  savings: number | null;
  flip: { low: number; high: number } | null;
  /** At or below Quick Sale. */
  strong: boolean;
  /** Less than half of Quick Sale: likely a scam, a different model or a damaged item. */
  suspicious: boolean;
  /** The offer the negotiation message proposes (rounded with the Stage B price steps). */
  offer: number;
}

type Tiers = Pick<Valuation, 'quickSale' | 'fairPrice' | 'topDollar' | 'currency' | 'status'>;

/**
 * STEAL below the fair band, OVERPRICED above it, FAIR inside. The band runs from halfway between
 * Quick Sale and Fair Price to halfway between Fair Price and Top Dollar, never narrower than ±5 %
 * of Fair Price (tight comps would otherwise flag a ₪10 difference).
 */
export function dealVerdict(v: Tiers, asking: number): DealVerdict | null {
  if (v.status !== 'ok' || !(asking > 0) || !(v.fairPrice > 0)) return null;
  const { quickSale: quick, fairPrice: fair, topDollar: top, currency } = v;
  const fairLow = Math.min(fair * 0.95, (quick + fair) / 2);
  const fairHigh = Math.max(fair * 1.05, (fair + top) / 2);
  const kind: VerdictKind = asking < fairLow ? 'steal' : asking > fairHigh ? 'overpriced' : 'fair';
  const diff = asking - fair;
  const round = (x: number) => roundPrice(x, currency);

  let offer: number;
  if (kind === 'overpriced') {
    // Open halfway between Quick Sale and Fair Price: room to meet at Fair Price.
    offer = round((quick + fair) / 2);
  } else if (kind === 'fair') {
    // A modest ~5 % ask, never below the fair band.
    offer = Math.max(round(fairLow), round(asking * 0.95));
  } else {
    offer = asking;
  }
  if (offer >= asking) offer = asking;

  return {
    kind,
    asking,
    currency,
    fairLow: round(fairLow),
    fairHigh: round(fairHigh),
    diff,
    diffPct: Math.round((Math.abs(diff) / fair) * 100),
    savings: kind === 'steal' ? fair - asking : null,
    flip: kind === 'steal' ? { low: fair - asking, high: top - asking } : null,
    strong: kind === 'steal' && asking <= quick,
    suspicious: asking < quick * 0.5,
    offer,
  };
}

// ---------------------------------------------------------------------------------------------
// Negotiation message (WhatsApp / Yad2 / Facebook)
// ---------------------------------------------------------------------------------------------

const SYMBOL: Record<Currency, string> = { ILS: '₪', USD: '$' };

/** Plain-text money for chat apps (no bidi isolates — WhatsApp renders them as boxes on some devices). */
export function plainMoney(amount: number, currency: Currency): string {
  return `${SYMBOL[currency]}${Math.round(amount).toLocaleString('en-US')}`;
}

export interface NegotiationInput {
  verdict: DealVerdict;
  tiers: Pick<Valuation, 'quickSale' | 'fairPrice' | 'topDollar'>;
  itemName: string;
  condition: PriceCheckCondition;
}

const COND_PHRASE: Record<PriceCheckCondition, { en: string; he: string }> = {
  like_new: { en: 'like-new', he: 'כמו חדש' },
  good: { en: 'good', he: 'טוב' },
  fair: { en: 'fair', he: 'סביר' },
};

/** Polite, data-backed message; the numbers come only from the deterministic valuation. */
export function negotiationMessage(i: NegotiationInput, lang: 'en' | 'he'): string {
  const { verdict: v, tiers: t, itemName: name } = i;
  const $ = (n: number) => plainMoney(n, v.currency);
  const cond = COND_PHRASE[i.condition][lang];

  if (lang === 'he') {
    const open = `היי, ראיתי את המודעה על ${name}. הפריט עדיין זמין?`;
    if (v.kind === 'steal') return `${open} אשמח לקנות במחיר שביקשת, ${$(v.asking)}, ולאסוף כבר היום. מתי נוח לך?`;
    if (v.kind === 'fair') {
      return `${open} המחיר נראה הוגן: פריטים דומים במצב ${cond} נמכרים בערך ב-${$(t.fairPrice)}. אם אאסוף היום, ${$(v.offer)} יתאים לך? תודה!`;
    }
    return `${open} בדקתי מכירות אחרונות של אותו דגם במצב ${cond}: הם נמכרים בין ${$(t.quickSale)} ל-${$(t.topDollar)}, בדרך כלל סביב ${$(t.fairPrice)}. האם ${$(v.offer)} יתאים לך? אוכל לאסוף כבר היום. תודה!`;
  }

  const open = `Hi! Is the ${name} still available?`;
  if (v.kind === 'steal') return `${open} I'm happy to pay your asking price of ${$(v.asking)} and can pick it up today. When works for you?`;
  if (v.kind === 'fair') {
    return `${open} Your price looks fair: similar ones in ${cond} condition go for about ${$(t.fairPrice)}. Would you take ${$(v.offer)} if I pick it up today? Thanks!`;
  }
  return `${open} I checked recent sales of the same model in ${cond} condition: they go for ${$(t.quickSale)}–${$(t.topDollar)}, usually around ${$(t.fairPrice)}. Would you consider ${$(v.offer)}? I can pick it up today. Thanks!`;
}

// ---------------------------------------------------------------------------------------------
// API contract: POST /price-check
// ---------------------------------------------------------------------------------------------

export const PriceCheckRequestSchema = z
  .strictObject({
    /** Free text as typed (used when no catalog key is chosen). */
    query: z.string().trim().min(2).max(120).optional(),
    /** `item_cache.normalized_key` of a tapped suggestion. */
    key: z.string().min(3).max(200).optional(),
    condition: z.enum(PRICE_CHECK_CONDITIONS).default('good'),
    /** Seller's asking price in the user's currency (optional). */
    asking_price: z.number().positive().max(10_000_000).nullable().optional(),
  })
  .refine((b) => !!b.query || !!b.key, { message: 'query or key is required' });
export type PriceCheckRequest = z.input<typeof PriceCheckRequestSchema>;

export interface PriceCheckSuggestion {
  key: string;
  title: string;
  category: Category;
  medianPrice: number | null;
  currency: Currency;
  sampleSize: number;
}

export type PriceCheckValuation = Pick<
  Valuation,
  'status' | 'currency' | 'quickSale' | 'fairPrice' | 'topDollar' | 'demandScore' | 'confidence' | 'n' | 'newPrices' | 'proof' | 'flags'
>;

export interface PriceCheckUsage {
  plan: 'free' | 'pro';
  used: number;
  limit: number;
  remaining: number;
  /** True when this item was already checked today (no extra count). */
  repeat: boolean;
}

export interface PriceCheckResponse {
  item: { key: string; title: string; category: Category; source: 'catalog' | 'free_text' };
  region: Region;
  currency: Currency;
  condition: PriceCheckCondition;
  /** All three conditions at once: switching chips never costs another check. */
  valuations: Record<PriceCheckCondition, PriceCheckValuation>;
  verdict: DealVerdict | null;
  usage: PriceCheckUsage;
  cache: string;
}

export const pickValuation = (v: Valuation): PriceCheckValuation => ({
  status: v.status,
  currency: v.currency,
  quickSale: v.quickSale,
  fairPrice: v.fairPrice,
  topDollar: v.topDollar,
  demandScore: v.demandScore,
  confidence: v.confidence,
  n: v.n,
  ...(v.newPrices ? { newPrices: v.newPrices } : {}),
  proof: v.proof,
  flags: v.flags,
});

