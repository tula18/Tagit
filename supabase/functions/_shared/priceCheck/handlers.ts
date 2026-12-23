/**
 * POST /price-check — no-photo valuation (Stage A skipped: $0 image tokens).
 *
 *   auth + device identity → rate limit → resolve item (catalog key | free text, auto-matched to the
 *   catalog only on an exact token match) → metering peek (402 before any comps spend) → comps
 *   (item_cache → CompsAdapter on a miss; Free = lite/active, Pro = full/sold) → deterministic Stage B
 *   for all three conditions → record the check (only when there is a valuation) → Deal Verdict.
 */
import { computeValuation } from '@tagit/shared/pricing/computeValuation.ts';
import { CATEGORIES, type Category, type Valuation } from '@tagit/shared/pricing/types.ts';
import {
  conditionAnswers,
  dealVerdict,
  declaredSignals,
  freeTextKey,
  pickValuation,
  PRICE_CHECK_CONDITIONS,
  type PriceCheckCondition,
  PriceCheckRequestSchema,
  type PriceCheckResponse,
  type PriceCheckSuggestion,
  type PriceCheckValuation,
  titleFromKey,
  titleKey,
} from '@tagit/shared/priceCheck/index.ts';

import { newPriceOn } from '../env.ts';
import { postHandler } from '../fn.ts';
import { orchestrateComps } from '../scan/comps.ts';
import { caller, COMPS_TIMEOUT_MS, type ScanDeps } from '../scan/handlers.ts';

export interface ConsumeResult {
  allowed: boolean;
  pro: boolean;
  used: number;
  limit: number;
  repeat: boolean;
}

export interface PriceCheckStore {
  suggest(q: string, region: 'IL' | 'US', limit: number): Promise<PriceCheckSuggestion[]>;
  item(key: string, region: 'IL' | 'US'): Promise<{ title: string | null; category: string } | null>;
  consume(i: {
    userId: string;
    deviceKey: string | null;
    key: string;
    region: 'IL' | 'US';
    condition: PriceCheckCondition;
    asking: number | null;
    verdict: string | null;
    commit: boolean;
  }): Promise<ConsumeResult>;
}

export interface PriceCheckDeps extends ScanDeps {
  priceStore: PriceCheckStore;
}

/** Requests per minute per account (on top of the daily metering). */
export const PRICE_CHECK_RPM = 20;

const tokens = (s: string) => new Set(titleKey(s).split(' ').filter(Boolean));

/**
 * Free text maps to a catalog item only when it names exactly that item: every typed word appears in
 * the item's brand/model/title, and every model word was typed ("iPhone 13" → Apple iPhone 13, but
 * "iPhone 13 Pro" stays free text instead of borrowing the cheaper model's comps).
 */
export function exactCatalogMatch(query: string, s: PriceCheckSuggestion): boolean {
  const q = tokens(query);
  const [, brand = '', model = ''] = s.key.split('|');
  const known = new Set([...tokens(brand), ...tokens(model), ...tokens(s.title ?? '')]);
  const modelWords = [...tokens(model)];
  return q.size > 0 && modelWords.length > 0 && [...q].every((w) => known.has(w)) && modelWords.every((w) => q.has(w));
}

const asCategory = (c: string): Category => ((CATEGORIES as readonly string[]).includes(c) ? (c as Category) : 'general');

export function createPriceCheckHandler(deps: PriceCheckDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const who = await caller(deps, { req, env, providers, raw });
    if (!who) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = PriceCheckRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const { query, key: pickedKey, condition, asking_price: askingRaw } = parsed.data;
    const asking = askingRaw ?? null;
    const uid = who.user.id;

    if (!who.tester && !(await deps.rateLimit(`price-check:${uid}`, 60, PRICE_CHECK_RPM))) return fail(429, 'RATE_LIMITED', 'too many price checks, try again in a minute');

    const region = who.devRegion ?? (await deps.store.marketRegion(uid));
    const currency = region === 'IL' ? 'ILS' : 'USD';

    // --- Resolve the item ------------------------------------------------------------------
    let item: PriceCheckResponse['item'];
    if (pickedKey) {
      const row = await deps.priceStore.item(pickedKey, region);
      const category = asCategory(row?.category ?? pickedKey.split('|')[0] ?? '');
      item = { key: pickedKey, title: row?.title || titleFromKey(pickedKey) || pickedKey, category, source: 'catalog' };
    } else {
      const text = query!.trim();
      const [best] = await deps.priceStore.suggest(text, region, 5).catch(() => [] as PriceCheckSuggestion[]);
      if (best && exactCatalogMatch(text, best)) {
        item = { key: best.key, title: best.title || titleFromKey(best.key), category: asCategory(best.category), source: 'catalog' };
      } else {
        const ft = freeTextKey(text);
        item = { key: ft.key, title: text, category: ft.category, source: 'free_text' };
      }
    }

    // --- Metering peek (nothing spent yet) ---------------------------------------------------
    // Staging tester pass: never metered (shown as an unlimited plan).
    const meter = (commit: boolean, verdict: string | null): Promise<ConsumeResult> =>
      who.tester ? Promise.resolve({ allowed: true, pro: true, used: 0, limit: 0, repeat: false }) : deps.priceStore.consume({ userId: uid, deviceKey: who.deviceKey, key: item.key, region, condition, asking, verdict, commit });
    const peek = await meter(false, null);
    const usageOf = (m: ConsumeResult) => ({ plan: m.pro ? ('pro' as const) : ('free' as const), used: m.used, limit: m.limit, remaining: Math.max(0, m.limit - m.used), repeat: m.repeat });
    if (!peek.allowed) {
      providers.telemetry.event('price_check_limit', { plan: peek.pro ? 'pro' : 'free', used: peek.used });
      return reply({ error: { code: 'PRICE_CHECK_LIMIT', message: 'daily price checks used up' }, usage: usageOf(peek) }, 402);
    }

    // --- Comps → Stage B for every condition -------------------------------------------------
    const nowMs = (deps.now ?? Date.now)();
    const comps = await orchestrateComps({
      adapter: providers.comps,
      store: deps.store,
      category: item.category,
      title: item.source === 'catalog' ? item.title : null,
      nowMs,
      query: {
        canonicalKey: item.key,
        searchQueries: { en: [item.title], he: [item.title] },
        gtin: null,
        region,
        tier: peek.pro ? 'full' : 'lite',
        needsVisualSearch: false,
        imageUrl: null,
        timeoutMs: COMPS_TIMEOUT_MS,
        devScenario: who.devScenario,
      },
    });
    if (comps.revalidate) deps.background(comps.revalidate);

    const stageA = declaredSignals({ key: item.key, category: item.category, title: item.title, catalogMatch: item.source === 'catalog' });
    const ilsPerUsd = await deps.store.fxIlsPerUsd();
    const useNewPrice = newPriceOn(env);
    // Demand = 30-day sold velocity. With Market off there are no Tagit sales, so Price Check counts every
    // sold comp (vendor + Tagit); with no sold comps at all the app shows "not enough data".
    const soldLast30d = comps.comps.filter((c) => (c.kind === 'tagit_sold' || c.kind === 'sold') && nowMs - Date.parse(c.observedAt) <= 30 * 86_400_000).length;
    const full: Record<PriceCheckCondition, Valuation> = Object.fromEntries(
      PRICE_CHECK_CONDITIONS.map((c) => [
        c,
        computeValuation({ comps: comps.comps, stageA, answers: conditionAnswers(c), region, currency, ilsPerUsd, nowMs, useNewPrice, soldLast30d }),
      ]),
    ) as Record<PriceCheckCondition, Valuation>;
    const valuations = Object.fromEntries(PRICE_CHECK_CONDITIONS.map((c) => [c, pickValuation(full[c])])) as Record<PriceCheckCondition, PriceCheckValuation>;
    const chosen = valuations[condition];
    const verdict = asking ? dealVerdict(chosen, asking) : null;

    // --- Record (charged only when a valuation exists) ---------------------------------------
    let usage = usageOf(peek);
    if (chosen.status === 'ok') {
      const done = await meter(true, verdict?.kind ?? null);
      if (!done.allowed) return reply({ error: { code: 'PRICE_CHECK_LIMIT', message: 'daily price checks used up' }, usage: usageOf(done) }, 402);
      usage = usageOf(done);
    }

    providers.telemetry.event('price_check', {
      source: item.source,
      status: chosen.status,
      cache: comps.cache,
      plan: usage.plan,
      verdict: verdict?.kind ?? null,
      repeat: usage.repeat,
    });

    const res: PriceCheckResponse = { item, region, currency, condition, valuations, verdict, usage, cache: comps.cache };
    return reply(res);
  });
}
