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

const UNIT_OR_YEAR = /^(\d+(\.\d+)?(gb|tb|mm|cm|inch|in|hz|mah|ml|l|kg|g|w|v|nd|rd|th|st)|(19|20)\d\d)$/;
const SEP = "[\\s\\-_./']*";

/**
 * The model number a title must carry ("JD102B" never matches a JD502B, "Hub M3" never a Hub M2), or null when the
 * model has none. Sizes, years and families ("600 Series") are not model numbers.
 */
export function modelNumberPattern(canonicalKey: string): RegExp | null {
  const model = (canonicalKey.split('|')[2] ?? '').toLowerCase();
  if (/(ps|playstation)\s*[345]\b/.test(model)) return new RegExp(`(ps|playstation|פלייסטיישן)${SEP}${/[345]/.exec(model.replace(/^.*?(ps|playstation)/, ''))![0]}(?!\\d)`, 'i');
  const words = model.split(/[\s,()/"]+/).filter(Boolean);
  const at = words.findIndex((w, i) => /\d/.test(w) && !UNIT_OR_YEAR.test(w) && words[i + 1] !== 'series');
  if (at < 0) return null;
  const token = words[at]!.replace(/[^\p{L}\p{N}]/gu, '');
  const runs = token.match(/\d+|\D+/g)!;
  const end = /\d$/.test(token) ? '(?!\\d|\\.\\d)' : '(?![a-z0-9])';
  const full = `${/^\d/.test(token) ? '(?<![\\d.])' : '(?<![a-z0-9])'}${runs.join(SEP)}${end}`;
  // "Jolida 102B", "Sony 1000XM4": sellers drop the leading letters of long numbers.
  const bare = /^\d/.test(token) ? '' : runs.slice(1).join('');
  return new RegExp(bare.length >= 4 ? `${full}|(?<![a-z0-9])${runs.slice(1).join(SEP)}${end}` : full, 'i');
}

export function hasModelNumber(title: string, canonicalKey: string): boolean {
  return modelNumberPattern(canonicalKey)?.test(title) ?? true;
}

const VERSION = ['pro|פרו', 'max|מקס', 'mini|מיני', 'lite|לייט', 'ultra|אולטרה'];

/** "iPhone 13 Pro", "Nest Hub Max": a version word right after the name makes it another model, unless the item has it too. */
export function isOtherVersion(title: string, canonicalKey: string): boolean {
  const [, , model = '', variant = ''] = canonicalKey.toLowerCase().split('|');
  const last = model.replace(/\([^)]*\)/g, ' ').match(/[\p{L}\p{N}]+/gu)?.at(-1);
  if (!last) return false;
  const words = VERSION.filter((v) => !v.split('|').some((w) => `${model} ${variant}`.includes(w))).join('|');
  return !!words && new RegExp(`${last.length < 3 ? '' : '(?<![\\p{L}\\p{N}])'}${last}[\\s\\-]*(${words})(?![\\p{L}\\p{N}])`, 'iu').test(title);
}

export function isRelevantTitle(title: string, canonicalKey: string, partsOrEmptyBox: boolean): boolean {
  if (!partsOrEmptyBox && IRRELEVANT_TITLE.test(title)) return false;
  const query = relevanceQuery(canonicalKey);
  if (!hasModelNumber(title, canonicalKey) || isOtherVersion(title, canonicalKey)) return false;
  if (!query) return true; // unbranded: nothing to match against; the outlier trim still applies.
  return trigramCoverage(query, title) >= MIN_TRIGRAM_OVERLAP;
}
