import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyzeGray,
  dHash,
  darkFraction,
  hammingDistance,
  laplacianVariance,
  meanLuma,
  pregateVerdict,
  resizeGray,
  rgbaToGray,
} from './imageMath.ts';

const W = 64;
const H = 64;
const img = (f: (x: number, y: number) => number) => {
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = Math.max(0, Math.min(255, Math.round(f(x, y))));
  return g;
};
const checker = img((x, y) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 220 : 40));
const flat = img(() => 128);
const gradient = img((x) => 40 + x * 2);

describe('rgbaToGray / resizeGray', () => {
  it('BT.601 luma, alpha ignored', () => {
    assert.deepEqual([...rgbaToGray(new Uint8Array([255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 255, 9]), 3, 1)], [76, 150, 29]);
    assert.throws(() => rgbaToGray(new Uint8Array(3), 1, 1), RangeError);
  });

  it('area-average preserves the mean and handles fractional boxes', () => {
    const r = resizeGray(gradient, W, H, 9, 8);
    assert.equal(r.length, 72);
    assert.ok(Math.abs(meanLuma(r) - meanLuma(gradient)) < 1e-9);
    assert.deepEqual([...resizeGray(new Uint8Array([0, 100, 200, 0]), 2, 2, 1, 1)], [75]);
  });
});

describe('laplacianVariance (blur)', () => {
  it('sharp texture ≫ flat/smooth', () => {
    assert.ok(laplacianVariance(checker, W, H) > 1000);
    assert.equal(laplacianVariance(flat, W, H), 0);
    assert.ok(laplacianVariance(gradient, W, H) < 1);
    assert.throws(() => laplacianVariance(new Uint8Array(4), 2, 2), RangeError);
  });
});

describe('luma / darkness', () => {
  it('mean and dark share', () => {
    assert.equal(meanLuma(flat), 128);
    assert.equal(darkFraction(img(() => 10)), 1);
    assert.equal(darkFraction(flat), 0);
    assert.equal(darkFraction(flat, 200), 1);
  });
});

describe('pregate verdicts (spec thresholds)', () => {
  it('maps metrics to BLURRY / TOO_DARK / TOO_BRIGHT / OK', () => {
    assert.equal(pregateVerdict({ laplacianVar: 59.9, luma: 120, darkShare: 0 }), 'BLURRY');
    assert.equal(pregateVerdict({ laplacianVar: 60, luma: 120, darkShare: 0 }), 'OK');
    assert.equal(pregateVerdict({ laplacianVar: 500, luma: 34, darkShare: 0 }), 'TOO_DARK');
    assert.equal(pregateVerdict({ laplacianVar: 500, luma: 90, darkShare: 0.61 }), 'TOO_DARK');
    assert.equal(pregateVerdict({ laplacianVar: 500, luma: 236, darkShare: 0 }), 'TOO_BRIGHT');
  });

  it('analyzeGray end-to-end', () => {
    assert.equal(analyzeGray(checker, W, H).verdict, 'OK');
    assert.equal(analyzeGray(flat, W, H).verdict, 'BLURRY');
    assert.equal(analyzeGray(img(() => 5), W, H).verdict, 'TOO_DARK');
    assert.equal(analyzeGray(img(() => 250), W, H).verdict, 'TOO_BRIGHT');
  });
});

describe('dHash', () => {
  it('is a signed 64-bit BigInt with left>right bit semantics', () => {
    const descending = new Uint8Array(72).map((_, i) => 255 - (i % 9) * 20);
    assert.equal(dHash(descending, 9, 8), -1n); // all 64 bits set → -1 as int64
    assert.equal(dHash(new Uint8Array(72).fill(7), 9, 8), 0n);
    const h = dHash(gradient, W, H);
    assert.equal(h, 0n); // brightness rises left→right: never left > right
    assert.ok(h >= -(2n ** 63n) && h < 2n ** 63n);
  });

  it('near-duplicates are close, different images are far', () => {
    const scene = (x: number, y: number) => 128 + 90 * Math.sin(x / 7) * Math.cos(y / 9);
    const a = dHash(img(scene), W, H);
    const noisy = img((x, y) => scene(x, y) + ((x * 7 + y * 13) % 5) - 2);
    const other = dHash(img((x, y) => (x * y) % 251), W, H);
    assert.ok(hammingDistance(a, dHash(noisy, W, H)) <= 6);
    assert.ok(hammingDistance(a, other) > 6);
  });

  it('hammingDistance handles signs', () => {
    assert.equal(hammingDistance(0n, -1n), 64);
    assert.equal(hammingDistance(5n, 5n), 0);
    assert.equal(hammingDistance(0b1011n, 0b0001n), 2);
  });
});
