import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeValuation } from './computeValuation.ts';
import { input, neutralAnswers, sold, stageA } from './fixtures.test-helpers.ts';
import { newPriceEstimate, onePerShop, usedShare } from './newPrice.ts';
import type { Category, Comp } from './types.ts';

const fresh = (price: number): Comp => sold(price, 1, { kind: 'new_retail' });
const NEW = [1900, 1950, 2000, 2000, 2000, 2050, 2100, 2100].map(fresh);
const KEY = 'audio|sony|wh-1000xm5|';

const val = (comps: Comp[], over = {}) => computeValuation(input({ comps, useNewPrice: true, ...over }));

describe('newPrice', () => {
  it('one share per type of item', () => {
    const cases: [string, Category, string][] = [
      ['phones|apple|iphone 13|128gb', 'phones', 'iphone'],
      ['phones|samsung|galaxy s24|', 'phones', 'phone'],
      ['computers|apple|macbook air m2|', 'computers', 'mac'],
      ['computers|dell|xps 13|', 'computers', 'computer'],
      ['audio|apple|airpods pro 2|', 'audio', 'earbuds'],
      ['audio|apple|airpods max|', 'audio', 'audio'],
      [KEY, 'audio', 'headphones'],
      ['general|sony|a7 iv|body', 'general', 'camera'],
      ['gaming|sony|playstation 5|', 'gaming', 'console'],
      ['gaming|sony|dualsense|playstation 5', 'gaming', 'gaming gear'],
      ['gaming|logitech|g923|', 'gaming', 'gaming gear'],
      ['general|cisco|switch 2960|', 'general', 'other'],
      ['appliances|irobot|roomba j7|', 'appliances', 'robot vacuum'],
      ['appliances|dyson|v11|', 'appliances', 'vacuum'],
      ['general|aqara|hub m3|', 'general', 'smart home'],
      ['appliances|bosch|washer|', 'appliances', 'appliance'],
      ['furniture||ikea kivik sofa|', 'furniture', 'furniture'],
    ];
    for (const [key, category, type] of cases) assert.equal(usedShare(key, category).type, type, key);
  });

  it('middle new price × share; odd prices do not move it', () => {
    const e = newPriceEstimate([2000, 2000, 2000, 1900, 2100, 145, 9000, 2050, 1950], KEY, 'audio')!;
    assert.deepEqual([e.value, e.n], [900, 7]);
  });

  it('no estimate: too few prices, prices of different things, or no model name', () => {
    assert.equal(newPriceEstimate([2000, 2100], KEY, 'audio'), null);
    assert.equal(newPriceEstimate([100, 200, 900, 2500, 4000], KEY, 'audio'), null);
    assert.equal(newPriceEstimate([2000, 2000, 2000], 'furniture|ikea||', 'furniture'), null);
    assert.equal(newPriceEstimate([2000, 2000, 2000], 'broken', 'general'), null);
  });

  it('a shop counts once, at its lowest price', () => {
    assert.deepEqual(onePerShop([{ source: 'a', price: 5950 }, { source: 'a', price: 5100 }, { source: 'b', price: 3900 }, { price: 1 }, { price: 1 }]), [5100, 3900, 1, 1]);
    assert.equal(val([...NEW.slice(0, 4).map((c) => ({ ...c, source: 'one shop' }))]).status, 'insufficient_comps');
  });

  it('a guessed share counts less than a measured one', () => {
    const p = [2000, 2000, 2000, 2000];
    assert.ok(newPriceEstimate(p, 'furniture||kivik|', 'furniture')!.weight < newPriceEstimate(p, KEY, 'audio')!.weight);
  });
});

describe('computeValuation with useNewPrice', () => {
  const used = [500, 520, 540, 540, 560, 580, 600, 620].map((p) => sold(p, 1, { kind: 'active_used' })); // about 465 after asking → sold

  it('off, or outside Israel: exactly the price without it', () => {
    const comps = [...used, ...NEW];
    const plain = computeValuation(input({ comps }));
    assert.equal(plain.newPrices, undefined);
    assert.deepEqual(computeValuation(input({ comps, useNewPrice: false })), plain);
    assert.deepEqual(val(comps, { region: 'US' }), plain);
  });

  it('lands between the two estimates and keeps the tiers in order', () => {
    const plain = computeValuation(input({ comps: [...used, ...NEW] }));
    const r = val([...used, ...NEW]);
    assert.ok(r.fairPrice > plain.fairPrice && r.fairPrice < 900, String(r.fairPrice));
    assert.ok(r.quickSale <= r.fairPrice && r.fairPrice <= r.topDollar);
    assert.deepEqual([r.n, r.newPrices, r.proof, r.flags.limitedData], [8, 8, 'active', false]);
  });

  it('no used listings: a price from new prices alone, marked as limited data', () => {
    const r = val(NEW);
    assert.deepEqual([r.status, r.fairPrice, r.n, r.newPrices, r.proof, r.flags.limitedData], ['ok', 900, 0, 8, 'limited', true]);
    assert.ok(r.quickSale < 900 && r.topDollar > 900 && r.confidence < 50);
    assert.ok(val(NEW, { answers: neutralAnswers({ multiplier: 0.7 }) }).fairPrice < 900);
    assert.equal(val([]).status, 'insufficient_comps');
  });

  it('estimates far apart are marked as limited data', () => {
    const r = val([...used.map((c) => ({ ...c, price: c.price / 2 })), ...NEW]);
    assert.deepEqual([r.flags.limitedData, r.confidence], [true, 45]);
  });

  it('real Tagit sales take over as they grow', () => {
    const sales = (k: number) => Array.from({ length: k }, () => sold(500, 1, { kind: 'tagit_sold' }));
    const few = val([...sales(3), ...NEW]).fairPrice;
    assert.ok(few > 500);
    assert.equal(val([...sales(10), ...NEW]).fairPrice, 500);
  });

  it('free listings (price 0) do not break the sum', () => {
    assert.equal(val([sold(0), sold(0), sold(0), ...NEW]).status, 'ok');
  });

  it('the share follows the item, not the shop title', () => {
    const r = val(NEW.map((c) => ({ ...c, title: 'IKEA Kivik sofa' })), { stageA: stageA({ canonical_key: 'furniture||ikea kivik sofa|', category: 'furniture' }) });
    assert.equal(r.fairPrice, 800);
  });
});
