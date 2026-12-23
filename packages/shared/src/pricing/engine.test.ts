/**
 * Pricing engine suite: `pnpm test:pricing`. Four parts:
 *   1. one price worked out by hand, step by step;
 *   2. whole items (made-up listings shaped like real search results), each with an exact expected price;
 *   3. junk listings that must not move a price;
 *   4. rules that must hold for any input, checked on 400 random markets (fixed seed: every run is the same).
 * A changed price in part 2 is not always a bug, but it must be a decision: update the numbers only after looking at why.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { conditionAnswers, declaredSignals } from '../priceCheck/index.ts';
import { MIN_CEILING_SHOPS, RETAIL_CEILING, computeValuation } from './computeValuation.ts';
import { NOW, daysAgo } from './fixtures.test-helpers.ts';
import { usedShare } from './newPrice.ts';
import type { Category, Comp, Currency, Valuation, ValuationInput } from './types.ts';

const FX = 3.5;
type Row = [title: string, price: number, days?: number];

const listing = (kind: Comp['kind'], currency: Currency) => ([title, price, days = 3]: Row): Comp => ({ kind, title, price, shipping: 0, currency, observedAt: daysAgo(days) });
/** Used listings abroad, in dollars. */
const usedUsd = listing('active_used', 'USD');
/** New prices in Israel, in shekels: [shop, title, price]. */
const shop = ([source, title, price]: [string, string, number]): Comp => ({ ...listing('new_retail', 'ILS')([title, price]), source });
const same = (title: string, prices: number[]): Row[] => prices.map((p) => [title, p]);
const shops = (title: string, prices: number[]) => prices.map((p, i) => shop([`shop ${i + 1}`, title, p]));

interface Item {
  key: string;
  category: Category;
  comps: Comp[];
}

function price(item: Item, over: Partial<ValuationInput> = {}, condition: 'like_new' | 'good' | 'fair' = 'good'): Valuation {
  return computeValuation({
    comps: item.comps,
    stageA: declaredSignals({ key: item.key, category: item.category, title: item.key, catalogMatch: true }),
    answers: conditionAnswers(condition),
    region: 'IL',
    currency: 'ILS',
    ilsPerUsd: FX,
    nowMs: NOW,
    useNewPrice: true,
    ...over,
  });
}
const tiers = (v: Valuation) => [v.quickSale, v.fairPrice, v.topDollar];

describe('1. a price worked out by hand', () => {
  const key = 'audio|sony|wh-1000xm4|';
  const title = 'Sony WH-1000XM4 Headphones';
  const used = same(title, Array<number>(8).fill(200)).map(usedUsd);
  const fresh = shops(title, [2000, 2000, 2000, 2000]);

  it('used listings only: $200 × 0.85 × 3.5 × 1.15 = ₪684 → ₪680', () => {
    assert.equal(price({ key, category: 'audio', comps: used }).fairPrice, 680);
  });

  it('new prices only: ₪2,000 × 0.45 = ₪900', () => {
    assert.equal(price({ key, category: 'audio', comps: fresh }).fairPrice, 900);
  });

  it('both: 684 × (900 / 684) ^ (0.4 / 1.4) = ₪740', () => {
    // Weights: used 8/8 = 1; new 0.8 × 4 shops / 8 = 0.4.
    assert.equal(price({ key, category: 'audio', comps: [...used, ...fresh] }).fairPrice, 740);
  });
});

// Each `about` range was written down before the engine ran: what a person would accept. `is` is the engine's exact answer.
const ITEMS: (Item & { name: string; about: [number, number]; is: [number, number, number]; proof: Valuation['proof'] })[] = [
  {
    name: 'phone with many used listings, other iPhones mixed in',
    key: 'phones|apple|iphone 13|128gb',
    category: 'phones',
    comps: [
      ...same('Apple iPhone 13 128GB Unlocked', [195, 205, 210, 215, 220, 225, 230, 235, 240, 250]).map(usedUsd),
      ...([['Apple iPhone 13 Pro 128GB', 390], ['Apple iPhone 13 Pro Max 256GB', 450], ['iPhone 13 mini 128GB', 150], ['Apple iPhone 13 for parts, cracked', 60], ['Apple iPhone 12 128GB', 140]] as Row[]).map(usedUsd),
      ...shops('אייפון Apple iPhone 13 128GB', [1450, 1550, 1600, 1700, 1750]),
    ],
    about: [700, 950],
    is: [780, 820, 870],
    proof: 'active',
  },
  {
    name: 'headphones',
    key: 'audio|sony|wh-1000xm4|',
    category: 'audio',
    comps: [...same('Sony WH-1000XM4 Wireless Headphones Black', [85, 95, 100, 105, 110, 115, 120, 130]).map(usedUsd), usedUsd(['Sony WH-1000XM5 Headphones', 210]), ...shops('אוזניות Sony WH-1000XM4', [990, 1050, 1090, 1150])],
    about: [330, 500],
    is: [360, 400, 440],
    proof: 'active',
  },
  {
    name: 'console, too few new prices to use',
    key: 'gaming|sony|playstation 5|',
    category: 'gaming',
    comps: [...same('Sony PlayStation 5 Console Disc Edition 825GB', [480, 500, 520, 540, 550, 560, 580, 600]).map(usedUsd), usedUsd(['Sony PlayStation 4 Console', 140]), ...shops('Sony PlayStation 5 Slim', [2400, 2600])],
    about: [1600, 2100],
    is: [1750, 1850, 1950],
    proof: 'active',
  },
  {
    name: 'nobody sells it used: price from new prices alone',
    key: 'bikes_sports|xiaomi|electric scooter 4|',
    category: 'bikes_sports',
    comps: shops('קורקינט חשמלי Xiaomi Electric Scooter 4', [1500, 1700, 1900, 2100, 2250]),
    about: [700, 1100],
    is: [710, 950, 1250],
    proof: 'limited',
  },
  {
    name: 'washing machine, used listings do not travel',
    key: 'appliances|bosch|wan28282|',
    category: 'appliances',
    comps: shops('מכונת כביסה Bosch WAN28282', [2690, 2790, 2890, 2990, 3090, 3190]),
    about: [900, 1500],
    is: [880, 1200, 1550],
    proof: 'limited',
  },
  {
    name: 'two used listings only',
    key: 'general|aqara|hub m3|',
    category: 'general',
    comps: [...same('Aqara Hub M3 Smart Home Hub', [75, 85]).map(usedUsd), usedUsd(['Aqara Hub M2', 35]), ...shops('Aqara Hub M3', [650, 680, 730, 750])],
    about: [220, 340],
    is: [210, 280, 360],
    proof: 'limited',
  },
  {
    name: 'rare amplifier, no new price; another model must not count',
    key: 'audio|jolida|jd102b|',
    category: 'audio',
    comps: ([['Jolida JD102B Tube Amplifier', 420], ['Jolida 102B integrated amp', 460], ['JoLida JD-102B EL84', 500], ['Jolida JD502B Tube Amplifier', 900], ['Jolida JD302B amp', 750]] as Row[]).map(usedUsd),
    about: [1350, 1750],
    is: [1450, 1550, 1700],
    proof: 'active',
  },
  {
    name: 'sold on Tagit: real sales count more than foreign asking prices',
    key: 'gaming|logitech|g923|',
    category: 'gaming',
    comps: [
      ...same('Logitech G923 Racing Wheel', [580, 600, 600, 610, 620, 640]).map(listing('tagit_sold', 'ILS')),
      ...same('Logitech G923 Racing Wheel and Pedals', [110, 120, 130, 140]).map(usedUsd),
    ],
    about: [500, 640],
    is: [540, 600, 620],
    proof: 'sold',
  },
];

describe('2. whole items', () => {
  for (const item of ITEMS) {
    it(`${item.name} → ₪${item.is.join(' / ')}`, () => {
      const v = price(item);
      assert.equal(v.status, 'ok');
      assert.ok(v.fairPrice >= item.about[0] && v.fairPrice <= item.about[1], `₪${v.fairPrice} is not a sensible price (₪${item.about.join('–')})`);
      assert.deepEqual(tiers(v), item.is);
      assert.equal(v.proof, item.proof);
    });
  }

  it('nothing found, or only other models → no price, never ₪0 shown as a value', () => {
    for (const comps of [[], [usedUsd(['Jolida JD502B Tube Amplifier', 900])], shops('Jolida JD102B', [4000, 4200])]) {
      assert.equal(price({ key: 'audio|jolida|jd102b|', category: 'audio', comps }).status, 'insufficient_comps');
    }
  });

  it('after 10 sales on Tagit the new price no longer counts', () => {
    const item = ITEMS.find((i) => i.key.includes('g923'))!;
    const sales = same('Logitech G923 Racing Wheel', Array<number>(10).fill(600)).map(listing('tagit_sold', 'ILS'));
    assert.equal(price({ ...item, comps: [...sales, ...shops('Logitech G923', [2400, 2500, 2600, 2700])] }).fairPrice, 600);
    assert.ok(price({ ...item, comps: [...sales.slice(0, 5), ...shops('Logitech G923', [2400, 2500, 2600, 2700])] }).fairPrice > 600);
  });

  it('condition: like new > good > fair', () => {
    const [a, b, c] = (['like_new', 'good', 'fair'] as const).map((k) => price(ITEMS[0]!, {}, k).fairPrice);
    assert.ok(a! > b! && b! > c!, `${a} / ${b} / ${c}`);
  });
});

describe('3. junk listings do not move the price', () => {
  const iphone = ITEMS[0]!;
  const clean = tiers(price(iphone));
  const JUNK: [string, Comp][] = [
    ['a newer model', usedUsd(['Apple iPhone 15 128GB', 480])],
    ['a Pro', usedUsd(['Apple iPhone 13 Pro 128GB', 260])],
    ['a Pro in Hebrew', usedUsd(['אייפון Apple iPhone 13 פרו', 260])],
    ['for parts', usedUsd(['Apple iPhone 13 for parts', 170])],
    ['for parts in Hebrew', usedUsd(['Apple iPhone 13 לחלקים', 170])],
    ['an empty box', usedUsd(['Apple iPhone 13 box only', 10])],
    ['a job lot', usedUsd(['lot of 10 Apple iPhone 13', 1900])],
    ['another brand', usedUsd(['Samsung Galaxy S13 phone', 90])],
    ['a typing mistake in the price', usedUsd(['Apple iPhone 13 128GB', 99_999])],
    ['a new Pro', shop(['shop 9', 'Apple iPhone 13 Pro 128GB', 3900])],
    ['the same shop again, dearer', shop(['shop 1', 'Apple iPhone 13 128GB', 1890])],
  ];
  // Five of each: a single odd one would be dropped for its price, and the title filter would never be tested.
  for (const [name, junk] of JUNK) {
    it(name, () => {
      const many = Array<Comp>(junk.price === 99_999 ? 1 : 5).fill(junk);
      assert.deepEqual(tiers(price({ ...iphone, comps: [...many, ...iphone.comps] })), clean);
      assert.deepEqual(tiers(price({ ...iphone, comps: [...iphone.comps, ...many] })), clean);
    });
  }

  it('one or two wrong "new" prices do not sink the price', () => {
    const used = iphone.comps.filter((c) => c.kind !== 'new_retail');
    const before = price({ ...iphone, comps: used }).fairPrice;
    const covers = shops('Apple iPhone 13 screen cover', [49, 59]);
    assert.equal(price({ ...iphone, comps: [...used, covers[0]!] }).fairPrice, before);
    assert.equal(price({ ...iphone, comps: [...used, ...covers, covers[0]!] }).fairPrice, before, 'the same shop twice is not a third shop');
    assert.equal(price({ ...iphone, comps: [covers[0]!, ...iphone.comps] }).flags.retailCapped, false);
  });

  it('a listing without a readable date still counts, and never crashes the price', () => {
    const undated = iphone.comps.map((c) => ({ ...c, observedAt: 'unknown' }));
    assert.deepEqual(tiers(price({ ...iphone, comps: undated })), clean);
  });
});

describe('4. rules for any input', () => {
  /** Small seeded generator (mulberry32). */
  let seed = 20261223;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const KEYS: [string, Category, string][] = [
    ['phones|apple|iphone 13|', 'phones', 'Apple iPhone 13'],
    ['audio|sony|wh-1000xm4|', 'audio', 'Sony WH-1000XM4'],
    ['furniture|ikea|kivik|', 'furniture', 'IKEA Kivik sofa'],
    ['appliances|dyson|v11|', 'appliances', 'Dyson V11'],
    ['general|makita|ddf484|', 'general', 'Makita DDF484'],
  ];
  const markets: Item[] = Array.from({ length: 400 }, () => {
    const [key, category, title] = KEYS[int(0, KEYS.length - 1)]!;
    const base = 10 ** (1.5 + rnd() * 2); // about $30 to $3,000
    const around = (middle: number) => Math.max(1, Math.round(middle * (0.6 + rnd() * 0.8)));
    const kinds = ['active_used', 'active_used', 'active_used', 'sold', 'tagit_sold'] as const;
    const used = Array.from({ length: int(0, 20) }, () => {
      const kind = kinds[int(0, 4)]!;
      return listing(kind, kind === 'tagit_sold' ? 'ILS' : 'USD')([title, around(kind === 'tagit_sold' ? base * FX : base), int(0, 200)]);
    });
    const fresh = shops(title, Array.from({ length: int(0, 12) }, () => around(base * FX * (1.2 + rnd() * 2))));
    return { key, category, comps: [...used, ...fresh] };
  });
  const priced = markets.filter((m) => price(m).status === 'ok');
  const step = (v: number) => (v >= 1000 ? 50 : 10);

  it('the random markets are a fair mix', () => {
    assert.ok(priced.length > 300 && priced.length < 400);
    assert.ok(priced.some((m) => price(m).n === 0) && priced.some((m) => price(m).flags.retailCapped));
  });

  it('quick ≤ fair ≤ top, all real, positive and rounded; confidence 0–100', () => {
    for (const m of priced) {
      const v = price(m);
      const [q, f, t] = tiers(v) as [number, number, number];
      assert.ok(q > 0 && q <= f && f <= t, `${q}/${f}/${t}`);
      for (const p of [q, f, t]) assert.equal(p % step(p), 0);
      assert.ok(v.confidence >= 0 && v.confidence <= 100);
    }
  });

  it('the order of the listings never matters', () => {
    for (const m of markets) {
      const other = [...m.comps].reverse();
      assert.deepEqual(tiers(price({ ...m, comps: other })), tiers(price(m)));
      const mixed = m.comps.map((c) => [rnd(), c] as const).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
      assert.deepEqual(tiers(price({ ...m, comps: mixed })), tiers(price(m)));
    }
  });

  it('a better condition is never cheaper', () => {
    for (const m of priced) {
      const [a, b, c] = (['like_new', 'good', 'fair'] as const).map((k) => price(m, {}, k).fairPrice);
      assert.ok(a! >= b! && b! >= c!, `${a} / ${b} / ${c}`);
    }
  });

  it('with 3 shops or more, a used item never costs more than 92% of new (plus rounding)', () => {
    let seen = 0;
    for (const m of priced) {
      const fresh = m.comps.filter((c) => c.kind === 'new_retail').map((c) => c.price).sort((a, b) => a - b);
      if (fresh.length < MIN_CEILING_SHOPS) continue;
      seen++;
      const middle = fresh[Math.ceil((fresh.length - 1) / 2)]!; // the ceiling uses the lower quarter, so it is under this
      const top = price(m).topDollar;
      assert.ok(top <= Math.max(10, RETAIL_CEILING * middle + step(top) / 2), `${top} for new at ${middle}`);
    }
    assert.ok(seen > 200);
  });

  it('prices twice as high give a result twice as high', () => {
    for (const m of priced) {
      const twice = price({ ...m, comps: m.comps.map((c) => ({ ...c, price: c.price * 2 })) }).fairPrice;
      assert.ok(Math.abs(twice - 2 * price(m).fairPrice) <= 2 * step(twice), `${price(m).fairPrice} → ${twice}`);
    }
  });

  it('with both sources the price lies between what each says alone', () => {
    let seen = 0;
    for (const m of priced) {
      const both = price(m);
      if (!both.newPrices || !both.n || both.flags.retailCapped) continue;
      const used = price({ ...m, comps: m.comps.filter((c) => c.kind !== 'new_retail') }).fairPrice;
      const fresh = price({ ...m, comps: m.comps.filter((c) => c.kind === 'new_retail') }).fairPrice;
      const slack = step(Math.max(used, fresh));
      assert.ok(both.fairPrice >= Math.min(used, fresh) - slack && both.fairPrice <= Math.max(used, fresh) + slack, `${used} + ${fresh} → ${both.fairPrice}`);
      seen++;
    }
    assert.ok(seen > 50);
  });

  it('new prices change nothing outside Israel or with the switch off', () => {
    for (const m of priced) {
      const off = price(m, { useNewPrice: false });
      assert.equal(off.newPrices, undefined);
      assert.deepEqual(price(m, { region: 'US', currency: 'USD' }), price(m, { region: 'US', currency: 'USD', useNewPrice: false }));
    }
  });

  it('every type of item keeps between 20% and 75% of the new price', () => {
    for (const [key, category] of KEYS) {
      const { share } = usedShare(key, category);
      assert.ok(share >= 0.2 && share <= 0.75);
    }
  });
});
