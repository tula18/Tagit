/**
 * Visual-search identity correction (deterministic, no LLM).
 *
 * When the vision model is unsure and Google Lens' top matches agree on a DIFFERENT brand
 * (e.g. vision read "Solida", Lens says "Jolida JD-102B …" ×4), the Lens consensus wins:
 * comps are re-fetched for it and the scan is relabelled. See ASSUMPTIONS.md.
 */

/** Words that describe the product type or the page, never a brand. */
const GENERIC = new Set(
  (
    'the and for with from new used sale buy price review reviews manual manuals pdf ebay amazon shop store official ' +
    'black white silver grey gray gold blue red green pink edition version original genuine vintage rare tested working ' +
    'tube tubes valve stereo integrated amplifier amp amps preamp preamplifier receiver speaker speakers audio hifi engine ' +
    'headphones headphone wireless bluetooth phone smartphone laptop camera lens console controller wheel mouse keyboard ' +
    'drill driver vacuum cleaner machine coffee maker watch bike bicycle shoes sneakers chair table sofa lamp set kit pack'
  ).split(' '),
);

export const LENS_CORRECTION_MAX_CONF = 0.75;
const TOP = 5;
const MIN_BRAND_HITS = 3;

export interface LensCorrection {
  brand: string;
  model: string | null;
  /** Marketplace search string, e.g. "Jolida 102B". */
  query: string;
}

/** Page-title noise after " | " / " - " / " – " is the site name. */
const head = (t: string) => t.split(/\s[|–—-]\s|\s\|/)[0]!.trim();
const words = (t: string) => head(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const norm = (w: string) => w.toLowerCase();

export function lensConsensus(lensTitles: readonly string[], brand: string | null): LensCorrection | null {
  const titles = lensTitles.slice(0, TOP).map(head).filter(Boolean);
  if (titles.length < MIN_BRAND_HITS) return null;
  const tokenSets = titles.map((t) => new Set(words(t).map(norm)));

  const brandLc = brand ? norm(brand) : null;
  if (brandLc && tokenSets.filter((s) => s.has(brandLc)).length >= MIN_BRAND_HITS) return null; // Lens agrees

  // Candidate brand: alphabetic, ≥3 letters, not generic, in ≥3 of the top titles; ties → first seen.
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const s of tokenSets) {
    for (const w of s) {
      if (w.length < 3 || /\d/.test(w) || GENERIC.has(w)) continue;
      if (!counts.has(w)) order.push(w);
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  for (const w of order) if ((counts.get(w) ?? 0) >= MIN_BRAND_HITS && (!best || counts.get(w)! > counts.get(best)!)) best = w;
  if (!best || best === brandLc) return null;

  // Model: a token with a digit, from titles that carry the new brand, seen in ≥2 of them; ties → first seen.
  const withBrand = titles.filter((_, i) => tokenSets[i]!.has(best!));
  const mCounts = new Map<string, { n: number; display: string }>();
  for (const t of withBrand) {
    const seen = new Set<string>();
    for (const w of words(t)) {
      const k = norm(w);
      if (!/\d/.test(k) || k.length < 2 || seen.has(k)) continue;
      seen.add(k);
      const e = mCounts.get(k);
      mCounts.set(k, { n: (e?.n ?? 0) + 1, display: e?.display ?? w.toUpperCase() });
    }
  }
  let model: string | null = null;
  let modelN = 1;
  for (const { n, display } of mCounts.values()) if (n > modelN) [model, modelN] = [display, n];

  const display = withBrand.map(words).flat().find((w) => norm(w) === best)!;
  const brandOut = display === display.toUpperCase() ? display[0] + display.slice(1).toLowerCase() : display[0]!.toUpperCase() + display.slice(1);
  return { brand: brandOut, model, query: model ? `${brandOut} ${model}` : brandOut };
}
