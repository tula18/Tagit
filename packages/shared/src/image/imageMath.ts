/**
 * On-device pre-gate math (spec §7.1 step 1, §9.2): pure functions over 8-bit grayscale buffers.
 * Decoding (upng-js) and resizing (expo-image-manipulator) live in apps/mobile/src/lib/pregate.ts.
 */

/** ITU-R BT.601 luma from an RGBA buffer (alpha ignored). */
export function rgbaToGray(rgba: Uint8Array, width: number, height: number): Uint8Array {
  if (rgba.length < width * height * 4) throw new RangeError('rgba buffer too small');
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = Math.round(0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!);
  }
  return out;
}

/** Area-average downsample (box filter) — deterministic, no native resampler needed. */
export function resizeGray(gray: Uint8Array, w: number, h: number, tw: number, th: number): Float64Array {
  const out = new Float64Array(tw * th);
  for (let ty = 0; ty < th; ty++) {
    const y0 = (ty * h) / th;
    const y1 = ((ty + 1) * h) / th;
    for (let tx = 0; tx < tw; tx++) {
      const x0 = (tx * w) / tw;
      const x1 = ((tx + 1) * w) / tw;
      let sum = 0;
      let area = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          sum += gray[y * w + x]! * wx * wy;
          area += wx * wy;
        }
      }
      out[ty * tw + tx] = sum / area;
    }
  }
  return out;
}

/** Variance of the 4-neighbour Laplacian over the interior pixels (blur metric; spec threshold < 60). */
export function laplacianVariance(gray: ArrayLike<number>, w: number, h: number): number {
  if (w < 3 || h < 3) throw new RangeError('image too small for Laplacian');
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = gray[i - w]! + gray[i + w]! + gray[i - 1]! + gray[i + 1]! - 4 * gray[i]!;
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

export function meanLuma(gray: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < gray.length; i++) s += gray[i]!;
  return s / gray.length;
}

/** Share of pixels darker than `threshold` (spec: > 60% dark → TOO_DARK). */
export function darkFraction(gray: ArrayLike<number>, threshold = 35): number {
  let dark = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i]! < threshold) dark++;
  return dark / gray.length;
}

/**
 * 9×8 difference hash → signed 64-bit BigInt (matches Postgres `bigint` in photo_hashes.dhash).
 * Bit order: row-major, MSB first; bit = 1 when the left pixel is brighter than its right neighbour.
 */
export function dHash(gray: Uint8Array, w: number, h: number): bigint {
  const small = w === 9 && h === 8 ? Float64Array.from(gray) : resizeGray(gray, w, h, 9, 8);
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits = (bits << 1n) | (small[y * 9 + x]! > small[y * 9 + x + 1]! ? 1n : 0n);
    }
  }
  return BigInt.asIntN(64, bits);
}

export function hammingDistance(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let n = 0;
  while (x) {
    x &= x - 1n;
    n++;
  }
  return n;
}

export type PregateVerdict = 'OK' | 'BLURRY' | 'TOO_DARK' | 'TOO_BRIGHT';

export const PREGATE = { blurMin: 60, darkLuma: 35, darkShare: 0.6, brightLuma: 235 } as const;

export interface PregateMetrics {
  laplacianVar: number;
  luma: number;
  darkShare: number;
}

/** Applies the spec thresholds; darkness/brightness is checked before blur (a black frame is also "flat"). */
export function pregateVerdict(m: PregateMetrics): PregateVerdict {
  if (m.luma < PREGATE.darkLuma || m.darkShare > PREGATE.darkShare) return 'TOO_DARK';
  if (m.luma > PREGATE.brightLuma) return 'TOO_BRIGHT';
  if (m.laplacianVar < PREGATE.blurMin) return 'BLURRY';
  return 'OK';
}

/** Full pre-gate on a 64×64 grayscale thumbnail. */
export function analyzeGray(gray: Uint8Array, w: number, h: number): PregateMetrics & { verdict: PregateVerdict; dhash: bigint } {
  const metrics = { laplacianVar: laplacianVariance(gray, w, h), luma: meanLuma(gray), darkShare: darkFraction(gray) };
  return { ...metrics, verdict: pregateVerdict(metrics), dhash: dHash(gray, w, h) };
}
