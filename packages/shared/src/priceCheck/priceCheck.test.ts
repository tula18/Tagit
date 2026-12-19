import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeValuation } from '../pricing/computeValuation.ts';
import { daysAgo, NOW } from '../pricing/fixtures.test-helpers.ts';
import type { Comp } from '../pricing/types.ts';
import {
  conditionAnswers,
  dealVerdict,
  declaredSignals,
  freeTextKey,
  guessCategory,
  negotiationMessage,
  pickValuation,
  plainMoney,
  PRICE_CHECK_CONDITIONS,
  PRICE_CHECK_LIMITS,
  PriceCheckRequestSchema,
  titleFromKey,
} from './index.ts';

const ILS = { status: 'ok' as const, currency: 'ILS' as const, quickSale: 900, fairPrice: 1000, topDollar: 1200 };

describe('dealVerdict', () => {
  it('fair band = midpoints of the tiers, at least ±5 % of Fair Price', () => {
    const v = dealVerdict(ILS, 1000)!;
    assert.equal(v.kind, 'fair');
    assert.equal(v.fairLow, 950); // min(950, 950)
    assert.equal(v.fairHigh, 1100); // max(1050, 1100)
  });

  it('STEAL below the band: savings vs Fair Price + flip range to Top Dollar', () => {
    const v = dealVerdict(ILS, 800)!;
    assert.equal(v.kind, 'steal');
    assert.equal(v.savings, 200);
    assert.deepEqual(v.flip, { low: 200, high: 400 });
    assert.equal(v.strong, true); // ≤ Quick Sale
    assert.equal(v.suspicious, false);
    assert.equal(v.offer, 800); // pay the asking price
    assert.equal(v.diffPct, 20);
  });

  it('STEAL between Quick Sale and the band is not "strong"', () => {
    const v = dealVerdict(ILS, 940)!;
    assert.equal(v.kind, 'steal');
    assert.equal(v.strong, false);
  });

  it('flags a suspiciously low price (< ½ Quick Sale)', () => {
    assert.equal(dealVerdict(ILS, 400)!.suspicious, true);
  });

  it('band edges are FAIR (inclusive)', () => {
    assert.equal(dealVerdict(ILS, 950)!.kind, 'fair');
    assert.equal(dealVerdict(ILS, 1100)!.kind, 'fair');
    assert.equal(dealVerdict(ILS, 1101)!.kind, 'overpriced');
  });

  it('OVERPRICED: counter-offer opens halfway between Quick Sale and Fair Price', () => {
    const v = dealVerdict(ILS, 1400)!;
    assert.equal(v.kind, 'overpriced');
    assert.equal(v.offer, 950);
    assert.equal(v.diff, 400);
    assert.equal(v.diffPct, 40);
    assert.equal(v.savings, null);
    assert.equal(v.flip, null);
  });

  it('FAIR: asks ~5 % off, never below the band, never above asking', () => {
    assert.equal(dealVerdict(ILS, 1080)!.offer, 1050); // 1026 → ₪50 step (≥ ₪1,000)
    assert.equal(dealVerdict(ILS, 960)!.offer, 950); // 912 → clamped to band low 950
    assert.equal(dealVerdict(ILS, 955)!.offer, 950);
  });

  it('a tight spread still gets a ±5 % band', () => {
    const v = dealVerdict({ ...ILS, quickSale: 990, topDollar: 1010 }, 1040)!;
    assert.equal(v.kind, 'fair');
    assert.equal(dealVerdict({ ...ILS, quickSale: 990, topDollar: 1010 }, 1060)!.kind, 'overpriced');
  });

  it('offer never exceeds asking (overpriced by a hair with wide tiers)', () => {
    const v = dealVerdict({ status: 'ok', currency: 'USD', quickSale: 100, fairPrice: 102, topDollar: 104 }, 108)!;
    assert.equal(v.kind, 'overpriced');
    assert.equal(v.offer, 100);
  });

  it('USD uses $5 steps', () => {
    const v = dealVerdict({ status: 'ok', currency: 'USD', quickSale: 180, fairPrice: 230, topDollar: 280 }, 330)!;
    assert.equal(v.offer, 205);
    assert.equal(v.currency, 'USD');
  });

  it('no verdict without data or price', () => {
    assert.equal(dealVerdict({ ...ILS, status: 'insufficient_comps' }, 900), null);
    assert.equal(dealVerdict(ILS, 0), null);
    assert.equal(dealVerdict(ILS, Number.NaN), null);
    assert.equal(dealVerdict({ ...ILS, fairPrice: 0 }, 900), null);
  });
});

describe('negotiationMessage', () => {
  const tiers = { quickSale: 900, fairPrice: 1000, topDollar: 1200 };
  const msg = (asking: number, lang: 'en' | 'he') =>
    negotiationMessage({ verdict: dealVerdict(ILS, asking)!, tiers, itemName: 'Sony WH-1000XM5', condition: 'good' }, lang);

  it('EN overpriced cites the sold range and proposes the counter-offer', () => {
    const m = msg(1400, 'en');
    assert.match(m, /^Hi! Is the Sony WH-1000XM5 still available\?/);
    assert.match(m, /₪900–₪1,200, usually around ₪1,000/);
    assert.match(m, /Would you consider ₪950\?/);
    assert.match(m, /good condition/);
  });

  it('HE overpriced is Hebrew, data-backed, with the same numbers', () => {
    const m = msg(1400, 'he');
    assert.match(m, /^היי, ראיתי את המודעה על Sony WH-1000XM5\./);
    assert.match(m, /בין ₪900 ל-₪1,200/);
    assert.match(m, /סביב ₪1,000/);
    assert.match(m, /האם ₪950 יתאים לך\?/);
    assert.match(m, /במצב טוב/);
  });

  it('fair: a modest offer, both languages', () => {
    assert.match(msg(1080, 'en'), /Would you take ₪1,050 if I pick it up today\?/);
    assert.match(msg(1080, 'he'), /₪1,050 יתאים לך\?/);
  });

  it('steal: lock it in at the asking price, both languages', () => {
    assert.match(msg(800, 'en'), /pay your asking price of ₪800/);
    assert.match(msg(800, 'he'), /במחיר שביקשת, ₪800/);
  });

  it('condition phrase follows the chip', () => {
    const m = negotiationMessage({ verdict: dealVerdict(ILS, 1400)!, tiers, itemName: 'X', condition: 'like_new' }, 'he');
    assert.match(m, /במצב כמו חדש/);
    assert.match(negotiationMessage({ verdict: dealVerdict(ILS, 1400)!, tiers, itemName: 'X', condition: 'fair' }, 'en'), /fair condition/);
  });

  it('plainMoney has no bidi isolates', () => {
    assert.equal(plainMoney(12500.4, 'ILS'), '₪12,500');
    assert.equal(plainMoney(5, 'USD'), '$5');
  });
});

describe('identity helpers', () => {
  it('guessCategory: EN + HE keywords, ordered rules, general fallback', () => {
    assert.equal(guessCategory('iPhone 14 Pro 128GB'), 'phones');
    assert.equal(guessCategory('אייפון 13'), 'phones');
    assert.equal(guessCategory('Xiaomi Scooter 4 Pro'), 'bikes_sports');
    assert.equal(guessCategory('PS5 Disc Edition'), 'gaming');
    assert.equal(guessCategory('MacBook Air M2'), 'computers');
    assert.equal(guessCategory('AirPods Pro 2'), 'audio');
    assert.equal(guessCategory('Dyson V11'), 'appliances');
    assert.equal(guessCategory('Nike Dunk Low'), 'sneakers_fashion');
    assert.equal(guessCategory('ספה תלת מושבית'), 'furniture');
    assert.equal(guessCategory('Vintage lamp'), 'general');
  });

  it('freeTextKey: no brand, the typed name is the model', () => {
    assert.deepEqual(freeTextKey('Sony WH-1000XM5'), { key: 'audio||sony wh 1000xm5|', category: 'audio' });
  });

  it('titleFromKey: casing rules + no repeated brand', () => {
    assert.equal(titleFromKey('phones|apple|iphone 14 pro|'), 'Apple iPhone 14 Pro');
    assert.equal(titleFromKey('audio|sony|wh 1000xm5|'), 'Sony WH 1000XM5');
    assert.equal(titleFromKey('gaming|sony|ps5|disc'), 'Sony PS5 Disc');
    assert.equal(titleFromKey('appliances|dyson|dyson v11|'), 'Dyson V11');
    assert.equal(titleFromKey('general|||'), '');
  });

  it('declaredSignals: no visual ceiling, confidence by source', () => {
    const s = declaredSignals({ key: 'audio|sony|wh 1000xm5|', category: 'audio', title: 'Sony WH-1000XM5', catalogMatch: true });
    assert.equal(s.brand, 'sony');
    assert.equal(s.max_visual_condition, 'like_new');
    assert.equal(s.id_confidence, 0.9);
    const f = declaredSignals({ key: 'general||old lamp|', category: 'general', title: 'old lamp', catalogMatch: false });
    assert.equal(f.brand, null);
    assert.equal(f.variant, null);
    assert.equal(f.id_confidence, 0.6);
    const empty = declaredSignals({ key: 'general|||', category: 'general', title: 'Thing', catalogMatch: false });
    assert.equal(empty.model, 'Thing');
  });

  it('conditionAnswers maps chips to template-range multipliers', () => {
    assert.deepEqual(
      PRICE_CHECK_CONDITIONS.map((c) => conditionAnswers(c).multiplier),
      [1.1, 1.0, 0.8],
    );
    assert.deepEqual(conditionAnswers('fair').labels, { en: ['Fair'], he: ['סביר'] });
  });

  it('limits: 3 free / day, Pro fair-use 100', () => {
    assert.deepEqual(PRICE_CHECK_LIMITS, { freePerDay: 3, proPerDay: 100 });
  });
});

describe('Stage B on declared signals (end-to-end, deterministic)', () => {
  const comps: Comp[] = [800, 850, 900, 950, 1000, 1050, 1100].map((p, i) => ({
    kind: 'sold',
    title: `Sony WH-1000XM5 headphones ${i}`,
    price: p,
    shipping: 0,
    currency: 'ILS',
    observedAt: daysAgo(i + 1),
  }));
  const run = (c: (typeof PRICE_CHECK_CONDITIONS)[number]) =>
    pickValuation(
      computeValuation({
        comps,
        stageA: declaredSignals({ key: 'audio|sony|wh 1000xm5|', category: 'audio', title: 'Sony WH-1000XM5', catalogMatch: true }),
        answers: conditionAnswers(c),
        region: 'IL',
        currency: 'ILS',
        ilsPerUsd: 3.7,
        nowMs: NOW,
      }),
    );

  it('three tiers, ordered by condition, identical on re-run', () => {
    const [ln, g, f] = [run('like_new'), run('good'), run('fair')];
    assert.equal(g.status, 'ok');
    assert.ok(ln.fairPrice > g.fairPrice && g.fairPrice > f.fairPrice);
    assert.ok(g.quickSale <= g.fairPrice && g.fairPrice <= g.topDollar);
    assert.deepEqual(run('good'), g);
    assert.equal(Object.keys(g).sort().join(','), 'confidence,currency,demandScore,fairPrice,flags,n,proof,quickSale,status,topDollar');
  });
});

describe('PriceCheckRequestSchema', () => {
  it('needs query or key; condition defaults to good', () => {
    assert.equal(PriceCheckRequestSchema.safeParse({}).success, false);
    const p = PriceCheckRequestSchema.parse({ query: '  iPhone 13 ' });
    assert.equal(p.query, 'iPhone 13');
    assert.equal(p.condition, 'good');
    assert.equal(PriceCheckRequestSchema.safeParse({ key: 'phones|apple|iphone 13|', asking_price: -1 }).success, false);
    assert.equal(PriceCheckRequestSchema.safeParse({ key: 'phones|apple|iphone 13|', asking_price: null, condition: 'fair' }).success, true);
    assert.equal(PriceCheckRequestSchema.safeParse({ key: 'x|y|z', extra: 1 }).success, false);
  });
});
