/** Comp relevance filter (spec §7.4 step 1). */

/** Spec regex: drop parts / empty-box / lots / replicas unless the user chose a parts/empty-box answer. */
export const IRRELEVANT_TITLE =
  /(for parts|לחלקים|broken|box only|קופסה בלבד|empty box|case only|lot of|bundle|replica)/i;

/** Minimum trigram coverage of the item's brand + model tokens inside a comp title. */
export const MIN_TRIGRAM_OVERLAP = 0.6;

/** pg_trgm-compatible trigram set: lowercase alnum words, each padded with two leading and one trailing space. */
export function trigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue;
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

/**
 * Share of the query's trigrams present in the target — the semantics of pg_trgm `word_similarity`
 * at word granularity, so a short "brand model" query can match a long marketplace title.
 */
export function trigramCoverage(query: string, target: string): number {
  const q = trigrams(query);
  if (q.size === 0) return 0;
  const t = trigrams(target);
  let hit = 0;
  for (const g of q) if (t.has(g)) hit++;
  return hit / q.size;
}

/** "cat|brand_norm|model_norm|variant" → "brand model" match query (category and variant are not required). */
export function relevanceQuery(canonicalKey: string): string {
  const [, brand = '', model = ''] = canonicalKey.split('|');
  return `${brand} ${model}`.replace(/[_-]+/g, ' ').trim();
}

export function isRelevantTitle(title: string, canonicalKey: string, partsOrEmptyBox: boolean): boolean {
  if (!partsOrEmptyBox && IRRELEVANT_TITLE.test(title)) return false;
  const query = relevanceQuery(canonicalKey);
  if (!query) return true; // unbranded: nothing to match against; the outlier trim still applies.
  return trigramCoverage(query, title) >= MIN_TRIGRAM_OVERLAP;
}
