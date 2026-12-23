import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { badgeEligibility, badgeEligible, highCloneClass, type BadgeInput } from './badgeEligible.ts';
import { computeValuation, demandScore, roundPrice, toCurrency } from './computeValuation.ts';
import { claimedConditionFromMultiplier, effectiveCondition } from './effectiveCondition.ts';
import { NOW, daysAgo, input, neutralAnswers, sold, stageA } from './fixtures.test-helpers.ts';

describe('roundPrice / toCurrency / demandScore', () => {
  it('rounds ILS to ₪50 at ≥1000, else ₪10; USD to $5; never to 0', () => {
    assert.equal(roundPrice(1024, 'ILS'), 1000);
    assert.equal(roundPrice(1026, 'ILS'), 1050);
    assert.equal(roundPrice(994, 'ILS'), 990);
    assert.equal(roundPrice(337, 'USD'), 335);
    assert.equal(roundPrice(1, 'ILS'), 10);
    assert.equal(roundPrice(0.4, 'USD'), 5);
  });

  it('converts both ways', () => {
    assert.equal(toCurrency(10, 'USD', 'ILS', 3.7), 37);
    assert.equal(toCurrency(37, 'ILS', 'USD', 3.7), 10);
    assert.equal(toCurrency(5, 'ILS', 'ILS', 3.7), 5);
  });

  it('demand saturates 0..100', () => {
    assert.equal(demandScore(0), 0);
    assert.equal(demandScore(-3), 0);
    assert.equal(demandScore(8), 63);
    assert.ok(demandScore(40) >= 99);
  });
});

describe('effectiveCondition', () => {
  const s = stageA();
  it('user may claim worse, never better than the photos', () => {
    assert.equal(effectiveCondition('like_new', { ...s, max_visual_condition: 'good' }), 'good');
    assert.equal(effectiveCondition('fair', { ...s, max_visual_condition: 'like_new' }), 'fair');
  });
  it('cracked screen / broken part force poor; major defect caps fair', () => {
    assert.equal(effectiveCondition('like_new', { ...s, visible_defects: [{ type: 'cracked_screen', severity: 'minor' }] }), 'poor');
    assert.equal(effectiveCondition('good', { ...s, visible_defects: [{ type: 'broken_part', severity: 'moderate' }] }), 'poor');
    assert.equal(effectiveCondition('like_new', { ...s, visible_defects: [{ type: 'dent', severity: 'major' }] }), 'fair');
    assert.equal(effectiveCondition('like_new', { ...s, visible_defects: [{ type: 'scratch', severity: 'minor' }] }), 'like_new');
  });
  it('prompt injection or low authenticity caps good; for-parts forces poor', () => {
    assert.equal(effectiveCondition('like_new', { ...s, prompt_injection_detected: true }), 'good');
    assert.equal(effectiveCondition('like_new', { ...s, photo_authenticity_confidence: 0.59 }), 'good');
    assert.equal(effectiveCondition('like_new', { ...s, photo_authenticity_confidence: 0.6 }), 'like_new');
    assert.equal(effectiveCondition('like_new', { ...s, is_for_parts_only: true }), 'poor');
  });
  it('claimedConditionFromMultiplier thresholds', () => {
    assert.equal(claimedConditionFromMultiplier(1.1), 'like_new');
    assert.equal(claimedConditionFromMultiplier(1.0), 'good');
    assert.equal(claimedConditionFromMultiplier(0.72), 'fair');
    assert.equal(claimedConditionFromMultiplier(0.3), 'poor');
  });
});

describe('computeValuation', () => {
  it('is deterministic and produces monotonic rounded tiers', () => {
    const a = computeValuation(input());
    const b = computeValuation(input());
    assert.deepEqual(a, b);
    assert.equal(a.status, 'ok');
    assert.ok(a.quickSale <= a.fairPrice && a.fairPrice <= a.topDollar);
    assert.equal(a.n, 8);
    assert.equal(a.proof, 'sold');
    assert.equal(a.fairPrice % 50, 0);
    assert.ok(a.topDollar <= Math.ceil((a.fairPrice * 1.35) / 50) * 50);
  });

  it('applies answer multipliers and flat deltas in the target currency', () => {
    const base = computeValuation(input());
    const worse = computeValuation(input({ answers: neutralAnswers({ multiplier: 0.72 }) }));
    const plus = computeValuation(input({ answers: neutralAnswers({ delta: { ILS: 180, USD: 50 } }) }));
    assert.ok(worse.fairPrice < base.fairPrice);
    assert.equal(worse.effectiveCondition, 'fair');
    assert.ok(plus.fairPrice >= base.fairPrice + 150);
  });

  it('caps the multiplier at the visual condition ceiling (never better than photos)', () => {
    const r = computeValuation(input({ answers: neutralAnswers({ multiplier: 1.1 }), stageA: stageA({ max_visual_condition: 'good' }) }));
    assert.equal(r.conditionMultiplier, 1.0);
    assert.equal(r.effectiveCondition, 'good');
  });

  it('for-parts forces 0.35× and ignores deltas', () => {
    const r = computeValuation(input({ stageA: stageA({ is_for_parts_only: true }), answers: neutralAnswers({ delta: { ILS: 500, USD: 100 } }) }));
    assert.equal(r.conditionMultiplier, 0.35);
    assert.equal(r.effectiveCondition, 'poor');
    assert.ok(r.fairPrice < 400);
    assert.equal(r.flags.forParts, true);
  });

  it('empty box caps every tier at 0.15 × median', () => {
    const r = computeValuation(input({ stageA: stageA({ is_empty_box_or_accessory_only: true }) }));
    assert.equal(r.flags.emptyBox, true);
    assert.ok(r.topDollar <= 160);
  });

  it('bundle is flagged', () => {
    assert.equal(computeValuation(input({ stageA: stageA({ is_bundle: true }) })).flags.bundle, true);
  });

  it('retail ceiling: top tier ≤ 0.92 × new retail p25, from 3 shops up', () => {
    const fresh = (price: number, n: number) => Array.from({ length: n }, (_, i) => ({ ...sold(price), kind: 'new_retail' as const, source: `shop ${i}` }));
    const comps = [...input().comps, ...fresh(1100, 3)];
    const r = computeValuation(input({ comps }));
    assert.equal(r.flags.retailCapped, true);
    assert.ok(r.topDollar <= Math.round(1100 * 0.92 / 50) * 50 + 50);
    const loose = computeValuation(input({ comps: [...input().comps, ...fresh(5000, 3)] }));
    assert.equal(loose.flags.retailCapped, false);
    assert.equal(computeValuation(input({ comps: [...input().comps, ...fresh(1100, 2)] })).flags.retailCapped, false);
  });

  it('imported USD comps get the Israel market factor; Tagit sales do not; USD output rounds to $5', () => {
    const usd = (kind: 'sold' | 'tagit_sold') => [270, 280, 290, 300].map((p) => sold(p, 3, { currency: 'USD', kind }));
    const imported = computeValuation(input({ comps: usd('sold') }));
    const tagit = computeValuation(input({ comps: usd('tagit_sold') }));
    assert.ok(imported.fairPrice > tagit.fairPrice);
    const custom = computeValuation(input({ comps: usd('sold'), marketFactor: 1 }));
    assert.equal(custom.fairPrice, tagit.fairPrice);
    const us = computeValuation(input({ comps: usd('sold'), region: 'US', currency: 'USD' }));
    assert.equal(us.fairPrice % 5, 0);
    assert.ok(us.fairPrice >= 270 && us.fairPrice <= 300);
  });

  it('active listings are discounted and lower confidence vs sold', () => {
    const active = computeValuation(input({ comps: input().comps.map((c) => ({ ...c, kind: 'active_used' as const })) }));
    const soldR = computeValuation(input());
    assert.ok(active.fairPrice < soldR.fairPrice);
    assert.equal(active.proof, 'active');
    assert.ok(active.confidence < soldR.confidence);
  });

  it('recency: old comps weigh less', () => {
    const comps = [sold(1000, 1), sold(1000, 2), sold(1000, 3), sold(2000, 400), sold(2000, 400)];
    assert.ok(computeValuation(input({ comps })).fairPrice < 1300);
  });

  it('includes shipping at 50% and drops irrelevant titles', () => {
    const comps = [sold(1000, 1, { shipping: 100 }), sold(1000, 2, { shipping: 100 }), sold(1000, 3, { shipping: 100 }), sold(50, 1, { title: 'Sony WH-1000XM5 box only' })];
    const r = computeValuation(input({ comps }));
    assert.equal(r.n, 3);
    assert.equal(r.fairPrice, 1050);
  });

  it('fewer than 3 comps → limited-data ballpark; zero → insufficient', () => {
    const r = computeValuation(input({ comps: [sold(1000), sold(1040)] }));
    assert.equal(r.flags.limitedData, true);
    assert.equal(r.proof, 'limited');
    assert.ok(r.topDollar > r.quickSale);
    const none = computeValuation(input({ comps: [], soldLast30d: 8 }));
    assert.equal(none.status, 'insufficient_comps');
    assert.equal(none.fairPrice, 0);
    assert.equal(none.demandScore, 63);
  });

  it('close alternates trigger model confirmation', () => {
    const r = computeValuation(
      input({ stageA: stageA({ top_3_alternates: [{ label: 'XM5', confidence: 0.5 }, { label: 'XM4', confidence: 0.4 }] }) }),
    );
    assert.equal(r.flags.needsModelConfirmation, true);
    assert.equal(computeValuation(input({ stageA: stageA({ top_3_alternates: [] }) })).flags.needsModelConfirmation, false);
  });

  it('demand flows through on priced results; zero-priced comps never divide by zero', () => {
    assert.equal(computeValuation(input({ soldLast30d: 8 })).demandScore, 63);
    const free = computeValuation(input({ comps: [sold(0), sold(0), sold(0)] }));
    assert.equal(free.iqrRatio, 0);
    assert.equal(free.fairPrice, 10);
  });

  it('future-dated comps are treated as today; NOW fixture sanity', () => {
    const r = computeValuation(input({ comps: [sold(1000, -5), sold(1000, 0), sold(1000, 1)] }));
    assert.equal(r.fairPrice, 1000);
    assert.equal(daysAgo(0), new Date(NOW).toISOString());
  });
});

describe('badgeEligible', () => {
  const ok = (): BadgeInput => ({
    stageA: stageA(),
    provenance: { source: 'camera', captureTokenValid: true, secondsSinceCapture: 30 },
    compsN: 8,
    iqrRatio: 0.3,
    identityConflict: false,
  });

  it('eligible when every rule passes', () => {
    assert.deepEqual(badgeEligibility(ok()), { eligible: true, failed: [] });
    assert.equal(badgeEligible(ok()), true);
  });

  it('reports each failed rule', () => {
    const bad: BadgeInput = {
      stageA: stageA({
        safety_ok: false,
        is_sellable_item: false,
        prompt_injection_detected: true,
        is_screen_or_stock_photo: true,
        photo_authenticity_confidence: 0.7,
        photos_match_same_item: false,
        label_matches_visual_model: 'no',
        is_bundle: true,
      }),
      provenance: { source: 'gallery', captureTokenValid: false, secondsSinceCapture: 601 },
      compsN: 4,
      iqrRatio: 0.61,
      identityConflict: true,
      lensTopTitles: ['Bose 700', 'Sony WH-1000XM5', 'JBL'],
    };
    assert.deepEqual(badgeEligibility(bad).failed.sort(), [
      'bundle', 'capture_token', 'few_comps', 'high_variance', 'identity_conflict', 'label_mismatch', 'lens_brand',
      'low_authenticity', 'not_camera', 'not_sellable', 'photos_mismatch', 'prompt_injection', 'screen_or_stock_photo',
      'stale_capture', 'unsafe',
    ].sort());
    assert.equal(badgeEligible({ ...ok(), provenance: { ...ok().provenance, secondsSinceCapture: -1 } }), false);
  });

  it('lens brand check passes with ≥ 2 of top-5 and is skipped without a Lens call', () => {
    assert.equal(badgeEligible({ ...ok(), lensTopTitles: ['Sony XM5', 'SONY wh1000', 'x', 'y', 'z', 'Sony (6th, ignored)'] }), true);
    assert.equal(badgeEligible({ ...ok(), stageA: stageA({ brand: null }), lensTopTitles: [] }), true);
  });

  it('high-clone classes never get GREAT DEAL', () => {
    const cases: [Parameters<typeof highCloneClass>[0], string | null][] = [
      [{ brand: 'Apple', model: 'AirPods Pro 2', category: 'audio' }, 'earbuds_apple'],
      [{ brand: 'Dyson', model: 'Supersonic HD08', category: 'appliances' }, 'dyson_hair'],
      [{ brand: 'Dyson', model: 'V11', category: 'appliances' }, null],
      [{ brand: 'Rolex', model: 'Submariner', category: 'general' }, 'watch_luxury'],
      [{ brand: 'Louis Vuitton', model: 'Neverfull', category: 'sneakers_fashion' }, 'bag_designer'],
      [{ brand: 'Nike', model: 'Air Jordan 1', category: 'sneakers_fashion' }, 'sneakers_hype'],
      [{ brand: 'Nike', model: 'Air Jordan 1', category: 'general' }, null],
      [{ brand: null, model: null, category: 'general' }, null],
    ];
    for (const [s, expected] of cases) assert.equal(highCloneClass(s), expected, JSON.stringify(s));
    assert.deepEqual(badgeEligibility({ ...ok(), stageA: stageA({ brand: 'Apple', model: 'AirPods Pro 2' }) }).failed, ['high_clone']);
  });
});
