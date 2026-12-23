import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { mad, median, quantile, trimOutliers, weightedQuantile } from './stats.ts';
import { IRRELEVANT_TITLE, hasModelNumber, isOtherVersion, isRelevantTitle, modelNumberPattern, relevanceQuery, trigramCoverage, trigrams } from './relevance.ts';

const w = (values: number[], weight = 1) => values.map((value) => ({ value, weight }));

describe('stats', () => {
  it('quantile matches R type 7', () => {
    assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
    assert.equal(quantile([4, 1, 3, 2], 0.5), 2.5);
    assert.equal(quantile([7], 0.9), 7);
    assert.equal(median([5, 1, 3]), 3);
    assert.throws(() => quantile([], 0.5), RangeError);
  });

  it('mad', () => {
    assert.equal(mad([1, 1, 2, 2, 4, 6, 9]), 1);
  });

  it('weightedQuantile: equal weights interpolate; heavy weights pull; extremes clamp', () => {
    assert.equal(weightedQuantile(w([10, 20]), 0.5), 15);
    assert.equal(weightedQuantile(w([42]), 0.1), 42);
    assert.equal(weightedQuantile([{ value: 10, weight: 3 }, { value: 20, weight: 1 }], 0.5), 10 + 10 * ((0.5 - 0.375) / (0.875 - 0.375)));
    assert.equal(weightedQuantile(w([1, 2, 3]), 0), 1);
    assert.equal(weightedQuantile(w([1, 2, 3]), 1), 3);
    assert.throws(() => weightedQuantile(w([1, 2], 0), 0.5), RangeError);
  });

  it('trimOutliers: Tukey for n ≥ 8', () => {
    const kept = trimOutliers(w([100, 101, 102, 103, 104, 105, 106, 107, 500])).map((i) => i.value);
    assert.deepEqual(kept, [100, 101, 102, 103, 104, 105, 106, 107]);
  });

  it('trimOutliers: MAD for n < 8, tiny samples untouched', () => {
    assert.deepEqual(trimOutliers(w([100, 102, 104, 106, 400])).map((i) => i.value), [100, 102, 104, 106]);
    assert.deepEqual(trimOutliers(w([1, 999])).map((i) => i.value), [1, 999]);
    // zero MAD keeps only values equal to the median
    assert.deepEqual(trimOutliers(w([5, 5, 5, 9])).map((i) => i.value), [5, 5, 5]);
  });
});

describe('relevance', () => {
  it('trigrams are pg_trgm-style and case/punctuation-insensitive', () => {
    assert.deepEqual([...trigrams('Ab')].sort(), ['  a', ' ab', 'ab '].sort());
    assert.equal(trigrams('').size, 0);
    assert.deepEqual(trigrams('SONY!!'), trigrams('sony'));
  });

  it('coverage of a short query inside a long title', () => {
    assert.equal(trigramCoverage('sony wh 1000xm5', 'Sony WH-1000XM5 Noise Cancelling Headphones Black'), 1);
    assert.ok(trigramCoverage('sony wh 1000xm5', 'Bose QuietComfort 45') < 0.3);
    assert.equal(trigramCoverage('', 'anything'), 0);
  });

  it('a title must carry the model number', () => {
    const cases: [string, string[], string[]][] = [
      ['audio|jolida|jd102b|', ['Jolida JD102B', 'JOLIDA JD-102B amp', 'Jolida 102B', 'jd 102 b'], ['Jolida JD502B', 'Jolida JD1021B', 'Jolida SJ102Bx']],
      ['general|aqara|hub m3|', ['Aqara M3 Hub', 'רכזת Aqara Hub M-3'], ['Aqara Hub M2', 'Aqara E1 Zigbee 3.0', 'Aqara M30']],
      ['audio|sony|wh-1000xm4|', ['Sony WH-1000XM4', 'WH1000XM4/B', 'Sony 1000XM4'], ['Sony WH-1000XM5', 'WF-1000XM45']],
      ['phones|apple|iphone 13|128gb', ['iPhone 13 128GB', 'אייפון 13', 'iphone13'], ['iPhone 14', 'iPhone 130', 'iPhone 12 from 2013']],
      ['gaming|sony|playstation 5|', ['PS5 Slim', 'PlayStation 5', 'פלייסטיישן 5'], ['PS4 Pro 500GB', 'PlayStation 4, 5 games']],
    ];
    for (const [key, yes, no] of cases) {
      for (const t of yes) assert.equal(hasModelNumber(t, key), true, `${key} ~ ${t}`);
      for (const t of no) assert.equal(hasModelNumber(t, key), false, `${key} !~ ${t}`);
    }
  });

  it('a version word after the name is another model, unless the item has it', () => {
    const cases: [string, string, boolean][] = [
      ['Apple iPhone 13 Pro 128GB', 'phones|apple|iphone 13|128gb', true],
      ['אייפון 13 פרו', 'phones|apple|iphone 13|128gb', true],
      ['iPhone 13 Mini', 'phones|apple|iphone 13|', true],
      ['iPhone 13 128GB, like the Pro', 'phones|apple|iphone 13|', false],
      ['iPhone 13 Pro 128GB', 'phones|apple|iphone 13 pro|', false],
      ['iPhone 13 Pro Max', 'phones|apple|iphone 13 pro|', true],
      ['Sony PS5 Pro 2TB', 'gaming|sony|playstation 5|', true],
      ['Google Nest Hub Max 10"', 'general|google|nest hub (2nd gen)|', true],
      ['Google Nest Hub 2nd Gen', 'general|google|nest hub|', false],
      ['PS5 Pro', 'gaming|sony|playstation 5|pro', false],
      ['anything pro', 'furniture|||', false],
      ['x pro', 'a|b|x pro max mini lite ultra|', false],
    ];
    for (const [title, key, want] of cases) assert.equal(isOtherVersion(title, key), want, `${title} / ${key}`);
    assert.equal(isRelevantTitle('Apple iPhone 13 Pro 128GB', 'phones|apple|iphone 13|128gb', false), false);
  });

  it('sizes, years and families are not model numbers', () => {
    for (const m of ['nest hub', '600 series', 'macbook air 2020', 'monitor 27in', 'nest hub (2nd gen)', '']) assert.equal(modelNumberPattern(`x|b|${m}|`), null, m);
    assert.equal(hasModelNumber('MacBook Pro M2', 'computers|apple|macbook pro 14in 2023 m3|'), false);
    assert.equal(hasModelNumber('anything', 'broken key'), true);
  });

  it('relevanceQuery takes brand + model from canonical_key', () => {
    assert.equal(relevanceQuery('audio|sony|wh-1000xm5|black'), 'sony wh 1000xm5');
    assert.equal(relevanceQuery('furniture|||'), '');
  });

  it('excludes parts/box/bundle titles (EN + HE) unless the user chose a parts answer', () => {
    const key = 'audio|sony|wh-1000xm5|';
    for (const t of ['Sony WH-1000XM5 for parts', 'Sony WH-1000XM5 לחלקים', 'Sony WH-1000XM5 BOX ONLY', 'lot of 3 Sony WH-1000XM5', 'Sony WH-1000XM5 replica']) {
      assert.equal(isRelevantTitle(t, key, false), false, t);
    }
    assert.equal(isRelevantTitle('Sony WH-1000XM5 for parts', key, true), true);
    assert.equal(isRelevantTitle('Bose 700', key, false), false);
    assert.equal(isRelevantTitle('Wooden table', 'furniture|||', false), true);
    assert.ok(IRRELEVANT_TITLE.test('קופסה בלבד'));
  });
});
