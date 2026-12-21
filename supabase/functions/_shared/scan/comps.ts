/**
 * Comps orchestrator (spec §7.1 prefetch + §7.4 step 10): L1 `item_cache` (exact key / GTIN /
 * pg_trgm ≥ 0.6 within cat|brand) → vendor fan-out on miss → high-variance sold-comps top-up →
 * first-party Tagit Market sold listings merged in → cache upsert. Condition-agnostic: the cache key
 * never includes condition, so every condition shares one cached comp set.
 */
import { quantile } from '@tagit/shared/pricing/stats.ts';

import type { Comp, CompsProviderAdapter, CompsQuery } from '../providers/types.ts';

const DAY = 86_400_000;

/** §7.4.10 TTLs: phones/consoles 14d · small electronics 21d · furniture/home 45d (others 21d, ASSUMPTIONS.md). */
export const CACHE_TTL_DAYS: Record<string, number> = {
  phones: 14,
  computers: 14,
  gaming: 14,
  audio: 21,
  appliances: 21,
  sneakers_fashion: 21,
  bikes_sports: 21,
  general: 21,
  furniture: 45,
};
export const HIGH_VARIANCE_IQR = 0.5;

export interface CacheRow {
  normalizedKey: string;
  compsJson: Comp[];
  expiresAt: string;
  createdAt: string;
  match: 'exact' | 'gtin' | 'trgm';
}

export interface CompsStore {
  lookup(q: { key: string; gtin: string | null; region: 'IL' | 'US' }): Promise<CacheRow | null>;
  upsert(row: { key: string; gtin: string | null; category: string; region: 'IL' | 'US'; comps: Comp[]; ttlDays: number; title?: string | null }): Promise<void>;
  tagitSold(q: { key: string; currency: 'ILS' | 'USD' }): Promise<Comp[]>;
}

export type CacheStatus = 'hit' | 'stale' | 'miss' | 'refreshed';

export interface OrchestratedComps {
  comps: Comp[];
  lensTitles: string[];
  cache: CacheStatus;
  sources: { name: string; ok: boolean; count: number; ms: number; error?: string }[];
  /** Background revalidation (stale-while-revalidate for Free): pass to EdgeRuntime.waitUntil. */
  revalidate: Promise<void> | null;
}

export interface CompsJob {
  adapter: CompsProviderAdapter;
  store: CompsStore;
  query: CompsQuery;
  category: string;
  nowMs: number;
  /** Display name stored with the cache row (Price Check autocomplete). */
  title?: string | null;
}

/** (Q3 − Q1) / median of raw prices. */
export function iqrRatioOf(values: number[]): number {
  const med = quantile(values, 0.5);
  return med > 0 ? (quantile(values, 0.75) - quantile(values, 0.25)) / med : 0;
}

const hasSold = (comps: Comp[]) => comps.some((c) => c.kind === 'sold');
/** Retail-only sets can't be valued (new prices only cap the range), so they are never cached or served. */
const hasUsed = (comps: Comp[]) => comps.some((c) => c.kind !== 'new_retail' && c.kind !== 'tagit_sold');

async function fetchFresh(job: CompsJob): Promise<Omit<OrchestratedComps, 'cache' | 'revalidate'>> {
  const first = await job.adapter.fetchComps(job.query);
  let comps = first.comps;
  const sources = [...first.sources];
  // High variance on lite (active listings) → top up with real sold comps (spec §7.1).
  if (job.query.tier === 'lite' && job.adapter.soldAvailable !== false) {
    const active = comps.filter((c) => c.kind === 'active_used').map((c) => c.price);
    if (active.length >= 4 && iqrRatioOf(active) > HIGH_VARIANCE_IQR) {
      const sold = await job.adapter.fetchComps({ ...job.query, tier: 'full', needsVisualSearch: false, parts: ['sold'] });
      comps = [...comps, ...sold.comps.filter((c) => c.kind === 'sold')];
      sources.push(...sold.sources.map((s) => ({ ...s, name: `${s.name}:variance` })));
    }
  }
  return { comps, lensTitles: first.lensTitles, sources };
}

async function persist(job: CompsJob, comps: Comp[]): Promise<void> {
  const external = comps.filter((c) => c.kind !== 'tagit_sold');
  if (!hasUsed(external)) return; // e.g. eBay down: don't pin a retail-only set for the whole TTL
  await job.store.upsert({
    key: job.query.canonicalKey,
    gtin: job.query.gtin,
    category: job.category,
    region: job.query.region,
    comps: external,
    ttlDays: CACHE_TTL_DAYS[job.category] ?? 21,
    title: job.title ?? null,
  });
}

/** Saved prices say nothing about whether the name was read right, so an unsure scan still gets its photo search. */
async function lensOnly({ adapter, query }: CompsJob): Promise<Pick<OrchestratedComps, 'lensTitles' | 'sources'>> {
  if (!query.needsVisualSearch || !query.imageUrl) return { lensTitles: [], sources: [] };
  const { lensTitles, sources } = await adapter.fetchComps({ ...query, parts: ['lens'] }).catch(() => ({ lensTitles: [], sources: [] }));
  return { lensTitles, sources };
}

export async function orchestrateComps(job: CompsJob): Promise<OrchestratedComps> {
  const { store, query, nowMs } = job;
  const currency = query.region === 'IL' ? 'ILS' : 'USD';
  const [cached, tagit] = await Promise.all([
    store.lookup({ key: query.canonicalKey, gtin: query.gtin, region: query.region }).catch(() => null),
    store.tagitSold({ key: query.canonicalKey, currency }).catch(() => [] as Comp[]),
  ]);

  const ttlMs = (CACHE_TTL_DAYS[job.category] ?? 21) * DAY;
  if (cached) {
    const age = nowMs - Date.parse(cached.createdAt);
    const fresh = Date.parse(cached.expiresAt) > nowMs;
    // A lite-only cached set can't serve a full (sold-proof) scan.
    const satisfies = hasUsed(cached.compsJson) && (query.tier === 'lite' || hasSold(cached.compsJson));
    if (satisfies && fresh) return { comps: [...cached.compsJson, ...tagit], ...(await lensOnly(job)), cache: 'hit', revalidate: null };
    if (satisfies && query.tier === 'lite' && age < 2 * ttlMs) {
      // Free: serve stale (≤ 2× TTL) and refresh asynchronously.
      const revalidate = fetchFresh({ ...job, query: { ...query, needsVisualSearch: false } }).then((r) => persist(job, r.comps)).catch(() => undefined);
      return { comps: [...cached.compsJson, ...tagit], ...(await lensOnly(job)), cache: 'stale', revalidate };
    }
  }

  const fresh = await fetchFresh(job);
  await persist(job, fresh.comps).catch(() => undefined);
  return { ...fresh, comps: [...fresh.comps, ...tagit], cache: cached ? 'refreshed' : 'miss', revalidate: null };
}
