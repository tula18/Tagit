/**
 * Used price worked out from today's new price in Israel (docs/PRICING_ENGINE.md, estimate E1). Pure arithmetic:
 * middle new price × the share a used item in good condition keeps.
 *
 * The share is of TODAY's new price, not the launch price. Measured that way it hardly depends on the model's age
 * (an older model's new price has already dropped), so there is one share per type of item.
 */
import { median, quantile, trimOutliers } from './stats.ts';
import type { Category } from './types.ts';

export const MIN_NEW_PRICES = 3;
/** Above this spread (IQR / median) the new prices are of different things, e.g. a sofa and its covers. */
export const MAX_NEW_SPREAD = 1.2;
/** How much the estimate counts next to a full set of used listings. */
export const NEW_PRICE_WEIGHT = 0.8;
/** A share that is a first guess and not a measurement counts less. */
export const GUESS_WEIGHT = 0.6;

export interface UsedShare {
  type: string;
  share: number;
  measured: boolean;
}

/** First match wins. Words are looked for in the item's key; a category limits the row to that category. */
const SHARES: (UsedShare & { words?: RegExp; category?: Category })[] = [
  { type: 'iphone', words: /\biphone/, share: 0.6, measured: true },
  { type: 'phone', category: 'phones', share: 0.5, measured: true },
  { type: 'mac', words: /\bmacbook|\bimac\b|\bmac (mini|studio)/, share: 0.7, measured: true },
  { type: 'computer', category: 'computers', share: 0.5, measured: false },
  { type: 'earbuds', words: /\bairpods(?! max)|\bbuds\b|\bearbuds|\bwf-/, share: 0.3, measured: true },
  { type: 'camera', words: /\bcamera|\bgopro|\bcanon\b|\bnikon\b|\bfujifilm|\bsony\|a\d/, share: 0.55, measured: true },
  { type: 'headphones', words: /headphone|\bwh-|\bxm\d|\bqc ?\d|quietcomfort/, share: 0.45, measured: true },
  { type: 'audio', category: 'audio', share: 0.45, measured: false },
  { type: 'gaming gear', category: 'gaming', words: /controller|dualsense|joy-?con|headset|\bgame\b/, share: 0.35, measured: false },
  { type: 'console', category: 'gaming', words: /playstation|\bps[345]\b|\bxbox|\bswitch\b|steam deck/, share: 0.52, measured: true },
  { type: 'gaming gear', category: 'gaming', share: 0.35, measured: false },
  { type: 'robot vacuum', words: /roomba|robot vac|roborock/, share: 0.25, measured: false },
  { type: 'vacuum', words: /dyson\|?.*\bv\d|cordless vacuum|stick vacuum/, share: 0.45, measured: true },
  { type: 'smart home', words: /\b(nest|hub|smart (plug|speaker|display|bulb)|echo dot)\b/, share: 0.4, measured: false },
  { type: 'tools', words: /dewalt|milwaukee|makita|\bdrill\b/, share: 0.4, measured: false },
  { type: 'appliance', category: 'appliances', share: 0.4, measured: false },
  { type: 'furniture', category: 'furniture', share: 0.4, measured: false },
  { type: 'bikes and sports', category: 'bikes_sports', share: 0.5, measured: false },
  { type: 'fashion', category: 'sneakers_fashion', share: 0.3, measured: true },
];
const OTHER: UsedShare = { type: 'other', share: 0.4, measured: false };

export function usedShare(canonicalKey: string, category: Category): UsedShare {
  const item = canonicalKey.toLowerCase().split('|').slice(1).join('|');
  const row = SHARES.find((s) => (!s.category || s.category === category) && (!s.words || s.words.test(item)));
  return row ? { type: row.type, share: row.share, measured: row.measured } : OTHER;
}

/** One price per shop, its lowest: a shop that lists the item six times is still one shop. Unknown shops all count. */
export function onePerShop(rows: readonly { source?: string; price: number }[]): number[] {
  const shops = new Map<string, number>();
  rows.forEach(({ source, price }, i) => {
    const shop = source ?? `#${i}`;
    shops.set(shop, Math.min(price, shops.get(shop) ?? Infinity));
  });
  return [...shops.values()];
}

export interface NewPriceEstimate {
  value: number;
  weight: number;
  /** New prices it is based on. */
  n: number;
}

/** `prices`: new prices in the target currency, already limited to the item itself. */
export function newPriceEstimate(prices: readonly number[], canonicalKey: string, category: Category): NewPriceEstimate | null {
  if (!canonicalKey.split('|')[2]?.trim()) return null; // no model name: the new prices could be of anything
  const kept = trimOutliers(prices.map((value) => ({ value, weight: 1 }))).map((p) => p.value);
  if (kept.length < MIN_NEW_PRICES) return null;
  const middle = median(kept);
  const spread = (quantile(kept, 0.75) - quantile(kept, 0.25)) / middle;
  if (spread > MAX_NEW_SPREAD) return null;
  const { share, measured } = usedShare(canonicalKey, category);
  const weight = (NEW_PRICE_WEIGHT * (measured ? 1 : GUESS_WEIGHT) * Math.min(1, kept.length / 8)) / (1 + spread);
  return { value: middle * share, weight, n: kept.length };
}
