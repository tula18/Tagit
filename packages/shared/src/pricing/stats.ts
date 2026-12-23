/** Deterministic robust statistics for Stage B (spec §7.4 steps 2–3). */

export interface Weighted {
  value: number;
  weight: number;
}

/** Linear-interpolated quantile (R type 7) of an unweighted sample. */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) throw new RangeError('quantile of empty sample');
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export function median(values: readonly number[]): number {
  return quantile(values, 0.5);
}

/** Median absolute deviation (unscaled). */
export function mad(values: readonly number[]): number {
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
}

/**
 * Weighted quantile: midpoint-of-cumulative-weight interpolation, so equal weights
 * reproduce the unweighted type-7-like ordering and the result is deterministic.
 */
export function weightedQuantile(items: readonly Weighted[], q: number): number {
  // Equal values are ordered by weight, so the order the listings arrived in never changes the result.
  const s = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value || a.weight - b.weight);
  if (s.length === 0) throw new RangeError('weighted quantile of empty sample');
  if (s.length === 1) return s[0]!.value;
  const total = s.reduce((acc, i) => acc + i.weight, 0);
  // Position of each item at the centre of its weight mass, normalised to [0, 1].
  let cum = 0;
  const pos = s.map((i) => {
    const p = (cum + i.weight / 2) / total;
    cum += i.weight;
    return p;
  });
  if (q <= pos[0]!) return s[0]!.value;
  if (q >= pos[pos.length - 1]!) return s[s.length - 1]!.value;
  let k = 0;
  while (pos[k + 1]! < q) k++;
  const t = (q - pos[k]!) / (pos[k + 1]! - pos[k]!);
  return s[k]!.value + (s[k + 1]!.value - s[k]!.value) * t;
}

/**
 * Outlier trim (§7.4 step 3): Tukey fences [Q1 − 1.5·IQR, Q3 + 1.5·IQR] when n ≥ 8,
 * else MAD rule |x − median| ≤ 3 · 1.4826 · MAD (a zero MAD keeps only values equal to the median).
 */
export function trimOutliers<T extends Weighted>(items: readonly T[]): T[] {
  if (items.length < 3) return [...items];
  const values = items.map((i) => i.value);
  if (items.length >= 8) {
    const q1 = quantile(values, 0.25);
    const q3 = quantile(values, 0.75);
    const iqr = q3 - q1;
    return items.filter((i) => i.value >= q1 - 1.5 * iqr && i.value <= q3 + 1.5 * iqr);
  }
  const m = median(values);
  const limit = 3 * 1.4826 * mad(values);
  return items.filter((i) => Math.abs(i.value - m) <= limit);
}
