/**
 * Wraps the price vendors: throws out listings of other items before anything is saved or priced
 * (docs/PRICING_ENGINE.md, step 0), and searches again when the shopping search came back with the wrong things.
 */
import { IRRELEVANT_TITLE, isRelevantTitle, relevanceQuery } from '@tagit/shared/pricing/relevance.ts';

import type { Comp, CompsProviderAdapter, CompsQuery, CompsResult } from '../../types.ts';
import { type ListingSorter, MAX_SORT_TITLES } from './listingSorter.ts';

/** Fewer matching new-price rows than this = a bad search. */
export const MIN_RETAIL_ROWS = 3;
/** Shopping results mix resale sites in with the shops; their rows are mostly used, so they never set the new price. */
const RESALE_SITE = /ebay|stockx|back ?market|swappa|mercari|poshmark|etsy|facebook|whatnot|reebelo|depop|vinted/i;

const newRows = (comps: Comp[]) => comps.filter((c) => c.kind === 'new_retail');

export class CheckedCompsAdapter implements CompsProviderAdapter {
  readonly name: string;
  readonly isMock: boolean;

  constructor(private readonly inner: CompsProviderAdapter, private readonly sorter: ListingSorter | null) {
    this.name = inner.name;
    this.isMock = inner.isMock;
  }

  get soldAvailable(): boolean | undefined {
    return this.inner.soldAvailable;
  }

  async fetchComps(query: CompsQuery): Promise<CompsResult> {
    const first = await this.inner.fetchComps(query);
    const item = relevanceQuery(query.canonicalKey);
    if (!item || query.parts?.join() === 'lens') return first; // nothing to match against / only the photo titles are used
    const sources = [...first.sources];
    const matches = (c: Comp) => !(c.kind === 'new_retail' && RESALE_SITE.test(c.source)) && isRelevantTitle(c.title, query.canonicalKey, true);
    let comps = first.comps.filter(matches);
    let weak = false;

    if (sources.some((s) => s.name === 'serper' && s.ok) && newRows(comps).length < MIN_RETAIL_ROWS) {
      // The plain "brand model" name often works when the first wording does not.
      const again = await this.inner.fetchComps({ ...query, parts: ['retail'], needsVisualSearch: false, searchQueries: { en: [item], he: [item] } });
      sources.push(...again.sources.map((s) => ({ ...s, name: `${s.name}:again` })));
      const seen = new Set(comps.map((c) => `${c.title}|${c.price}`));
      comps = [...comps, ...again.comps.filter((c) => matches(c) && !seen.has(`${c.title}|${c.price}`))];
      weak = newRows(comps).length < MIN_RETAIL_ROWS;
    }

    // "For parts" rows are only used when the user says so; pricing drops them otherwise, so they skip the sorter.
    const ask = comps.filter((c) => !IRRELEVANT_TITLE.test(c.title)).slice(0, MAX_SORT_TITLES);
    if (this.sorter && ask.length) {
      const started = Date.now();
      try {
        const { same, used } = await this.sorter(item, ask.map((c) => c.title));
        const usedRows = new Set(used.map((i) => ask[i]!));
        // A used or display unit in a shop says nothing about the new price.
        const keep = new Set(same.map((i) => ask[i]!).filter((c) => c.kind !== 'new_retail' || !usedRows.has(c)));
        comps = comps.filter((c) => keep.has(c) || IRRELEVANT_TITLE.test(c.title));
        sources.push({ name: 'sorter', ok: true, count: keep.size, ms: Date.now() - started });
      } catch (e) {
        weak = true;
        sources.push({ name: 'sorter', ok: false, count: 0, ms: Date.now() - started, error: (e instanceof Error ? e.message : String(e)).slice(0, 120) });
      }
    }
    return { comps, lensTitles: first.lensTitles, sources, weak };
  }
}
