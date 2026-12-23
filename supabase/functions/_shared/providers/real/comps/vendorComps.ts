/**
 * VendorCompsAdapter (beta/prod): fan-out to the comps vendors with a 4s AbortController deadline
 * each and per-vendor circuit breakers (spec §3.1 / §7.1):
 *   • Visual search — Scrapingdog Google Lens, fallback SearchAPI.io Google Lens (only when asked:
 *     id_confidence < 0.85 and no GTIN/OCR lock).
 *   • Serper.dev Shopping (gl=il / gl=us) → `new_retail` ceiling anchor.
 *   • Lite: eBay Browse API active listings (`active_used`); when eBay is unavailable (not configured,
 *     down or breaker open), SearchAPI.io Google Shopping `condition=used` (US, Pre-owned rows only).
 *   • Full (Pro 1–60 / packs) and high-variance: CompsAPI sold comps, fallback Trawl (`sold`).
 * Vendor failures degrade to fewer comps, never to an error (Stage B handles limited data).
 * CompsAPI / Trawl request/response shapes are ASSUMED (ASSUMPTIONS.md) and verified in Phase 6.
 */
import type { Comp, CompsProviderAdapter, CompsQuery, CompsResult } from '../../types.ts';
import type { FetchLike } from '../vision/common.ts';

export interface VendorKeys {
  scrapingdogKey: string;
  searchapiKey: string;
  serperKey: string;
  ebayClientId: string;
  ebayClientSecret: string;
  compsapiKey: string;
  trawlKey: string;
  compsapiBaseUrl?: string;
  trawlBaseUrl?: string;
}

/** Google Shopping condition labels that mean second-hand ("Pre-owned", "Used", "Refurbished"). */
const USED_CONDITION_RE = /pre-?owned|used|refurb/i;

/** Google Lens via Scrapingdog / SearchAPI routinely needs 4–7 s; it runs while the user answers questions. */
export const LENS_TIMEOUT_MS = 8000;

export type CompsPart = NonNullable<CompsQuery['parts']>[number];

/** Opens after 3 consecutive failures; half-opens after 60s. Per isolate (best effort). */
export class CircuitBreaker {
  private failures = new Map<string, number>();
  private openUntil = new Map<string, number>();
  constructor(
    private readonly threshold = 3,
    private readonly coolDownMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  isOpen(name: string): boolean {
    return (this.openUntil.get(name) ?? 0) > this.now();
  }
  success(name: string): void {
    this.failures.delete(name);
    this.openUntil.delete(name);
  }
  failure(name: string): void {
    const n = (this.failures.get(name) ?? 0) + 1;
    this.failures.set(name, n);
    if (n >= this.threshold) this.openUntil.set(name, this.now() + this.coolDownMs);
  }
}

/** The currency a price text names; null when it names another one (₹, €, CA$ ...), undefined when it names none. */
export function currencyOf(text: string): 'ILS' | 'USD' | null | undefined {
  if (/₪|ILS|ש"ח|NIS/i.test(text)) return 'ILS';
  if (/US\s?\$|USD/i.test(text)) return 'USD';
  if (/[a-z]\s?\$/i.test(text)) return null;
  if (text.includes('$')) return 'USD';
  return /\p{Sc}|\b(Rs|INR|EUR|GBP|AED|SAR|CAD|AUD|CHF|PLN|TRY|JPY|CNY|kr|zł)\b/iu.test(text) ? null : undefined;
}

/** "₪1,234.90" / "$12.99" / "1.234,50 ₪" → { value, currency } (null when not ILS/USD). */
export function parseMoney(raw: string | number | null | undefined, fallbackCurrency: 'ILS' | 'USD'): { value: number; currency: 'ILS' | 'USD' } | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? { value: raw, currency: fallbackCurrency } : null;
  if (!raw) return null;
  const named = currencyOf(raw);
  const currency = named === undefined ? fallbackCurrency : named;
  if (!currency) return null;
  let digits = raw.replace(/[^\d.,]/g, '');
  // "1.234,50" (EU) vs "1,234.50" (US): the last separator with 2 trailing digits is the decimal one.
  if (/,\d{2}$/.test(digits) && digits.includes('.')) digits = digits.replace(/\./g, '').replace(',', '.');
  else digits = digits.replace(/,/g, '');
  const value = Number.parseFloat(digits);
  return Number.isFinite(value) && value > 0 ? { value, currency } : null;
}

const nowIso = () => new Date().toISOString();

export class VendorCompsAdapter implements CompsProviderAdapter {
  readonly name = 'VendorCompsAdapter';
  readonly isMock = false;
  private ebayToken: { token: string; exp: number } | null = null;

  constructor(
    private readonly keys: VendorKeys,
    private readonly fetchImpl: FetchLike = fetch,
    readonly breaker = new CircuitBreaker(),
  ) {}

  /** True when a paid sold-comps vendor (CompsAPI or Trawl) is connected. Optional in every environment. */
  get soldAvailable(): boolean {
    return !!(this.keys.compsapiKey || this.keys.trawlKey);
  }

  /**
   * Which vendor groups a query needs (orchestrator may ask for `sold` only on high variance).
   * Without a sold vendor, `sold` degrades to free eBay `active` listings, so results are honestly labelled
   * "Market estimate · Active listings"; adding COMPSAPI_KEY / TRAWL_API_KEY upgrades them with no code change.
   */
  static partsFor(q: CompsQuery, soldAvailable = true): CompsPart[] {
    const base: CompsPart[] = q.parts ?? ['retail', q.tier === 'full' ? 'sold' : 'active'];
    const parts = soldAvailable ? [...base] : base.map((p): CompsPart => (p === 'sold' ? 'active' : p));
    if (!q.parts && q.needsVisualSearch && q.imageUrl) parts.unshift('lens');
    return [...new Set(parts)];
  }

  async fetchComps(query: CompsQuery): Promise<CompsResult> {
    const parts = VendorCompsAdapter.partsFor(query, this.soldAvailable);
    const sources: CompsResult['sources'] = [];
    const lensTitles: string[] = [];
    const jobs: Promise<Comp[]>[] = [];
    const run = (name: string, fn: (signal: AbortSignal) => Promise<Comp[]>) => this.guarded(name, query.timeoutMs, fn, sources);

    if (parts.includes('lens')) {
      jobs.push(
        this.chain([
          ['scrapingdog', (s) => this.lensScrapingdog(query, s, lensTitles)],
          ['searchapi', (s) => this.lensSearchApi(query, s, lensTitles)],
        ], Math.max(query.timeoutMs, LENS_TIMEOUT_MS), sources),
      );
    } else if (query.needsVisualSearch) {
      // Diagnostics: visual search was wanted but not run (e.g. no signed image URL).
      sources.push({ name: 'lens', ok: false, count: 0, ms: 0, error: query.imageUrl ? 'parts override' : 'no image url' });
    }
    if (parts.includes('retail')) jobs.push(run('serper', (s) => this.serperShopping(query, s)));
    if (parts.includes('active')) {
      jobs.push(
        this.chain([
          ['ebay', (s) => this.ebayActive(query, s)],
          ['searchapi_used', (s) => this.usedShopping(query, s)],
        ], query.timeoutMs, sources),
      );
    }
    if (parts.includes('sold')) {
      jobs.push(
        this.chain([
          ['compsapi', (s) => this.soldVendor('compsapi', this.keys.compsapiKey, this.keys.compsapiBaseUrl ?? 'https://api.compsapi.com', query, s)],
          ['trawl', (s) => this.soldVendor('trawl', this.keys.trawlKey, this.keys.trawlBaseUrl ?? 'https://api.trawl.dev', query, s)],
        ], query.timeoutMs, sources),
      );
    }
    const results = await Promise.all(jobs);
    return { comps: results.flat(), lensTitles, sources };
  }

  /** Runs one vendor under the deadline + breaker; failures resolve to [] and are recorded. */
  private async guarded(
    name: string,
    timeoutMs: number,
    fn: (signal: AbortSignal) => Promise<Comp[]>,
    sources: CompsResult['sources'],
  ): Promise<Comp[]> {
    const r = await this.tryVendor(name, timeoutMs, fn);
    sources.push({ name, ok: r.out !== null, count: r.out?.length ?? 0, ms: r.ms, ...(r.error ? { error: r.error } : {}) });
    return r.out ?? [];
  }

  private async tryVendor(name: string, timeoutMs: number, fn: (signal: AbortSignal) => Promise<Comp[]>): Promise<{ out: Comp[] | null; ms: number; error?: string }> {
    const started = Date.now();
    if (this.breaker.isOpen(name)) return { out: null, ms: 0, error: 'breaker open' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const out = await fn(ctrl.signal);
      this.breaker.success(name);
      return { out, ms: Date.now() - started };
    } catch (e) {
      this.breaker.failure(name);
      const error = ctrl.signal.aborted ? 'timeout' : (e instanceof Error ? e.message : String(e)).slice(0, 120);
      console.warn(`comps vendor ${name} failed: ${error}`);
      return { out: null, ms: Date.now() - started, error };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Primary → fallback: the fallback runs only when the primary failed (not when it returned 0 rows). */
  private async chain(
    steps: [string, (signal: AbortSignal) => Promise<Comp[]>][],
    timeoutMs: number,
    sources: CompsResult['sources'],
  ): Promise<Comp[]> {
    for (const [name, fn] of steps) {
      const r = await this.tryVendor(name, timeoutMs, fn);
      sources.push({ name, ok: r.out !== null, count: r.out?.length ?? 0, ms: r.ms, ...(r.error ? { error: r.error } : {}) });
      if (r.out !== null) return r.out;
    }
    return [];
  }

  private async getJson(url: string, init: RequestInit, signal: AbortSignal): Promise<unknown> {
    const res = await this.fetchImpl(url, { ...init, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  private query(q: CompsQuery, lang: 'en' | 'he'): string {
    return q.searchQueries[lang][0] ?? q.searchQueries.en[0] ?? q.canonicalKey.split('|').slice(1).join(' ').trim();
  }

  // --- Visual search -------------------------------------------------------------------------
  private lensRows(matches: { title?: string; link?: string; price?: unknown }[], titles: string[]): Comp[] {
    const out: Comp[] = [];
    for (const m of matches.slice(0, 20)) {
      if (m.title && titles.length < 5) titles.push(m.title);
      const p = m.price as { value?: string; extracted_value?: number; currency?: string } | string | undefined;
      // Lens finds shops worldwide: a price whose currency is not named is not guessed (rupees were once read as shekels).
      const cur = currencyOf(typeof p === 'object' && p ? `${p.currency ?? ''} ${p.value ?? ''}` : String(p ?? ''));
      const money = cur ? parseMoney(typeof p === 'object' && p ? (p.extracted_value ?? p.value ?? null) : (p ?? null), cur) : null;
      if (m.title && money) {
        out.push({ source: 'lens', kind: 'active_used', title: m.title, price: money.value, shipping: 0, currency: money.currency, condition: null, observedAt: nowIso(), url: m.link ?? null });
      }
    }
    return out;
  }

  private async lensScrapingdog(q: CompsQuery, signal: AbortSignal, titles: string[]): Promise<Comp[]> {
    if (!this.keys.scrapingdogKey || !q.imageUrl) throw new Error('not configured');
    const u = new URL('https://api.scrapingdog.com/google_lens');
    u.searchParams.set('api_key', this.keys.scrapingdogKey);
    u.searchParams.set('url', q.imageUrl);
    const body = (await this.getJson(u.toString(), {}, signal)) as { lens_results?: { title?: string; link?: string; price?: unknown }[]; visual_matches?: { title?: string; link?: string; price?: unknown }[] };
    return this.lensRows(body.visual_matches ?? body.lens_results ?? [], titles);
  }

  private async lensSearchApi(q: CompsQuery, signal: AbortSignal, titles: string[]): Promise<Comp[]> {
    if (!this.keys.searchapiKey || !q.imageUrl) throw new Error('not configured');
    const u = new URL('https://www.searchapi.io/api/v1/search');
    u.searchParams.set('engine', 'google_lens');
    u.searchParams.set('url', q.imageUrl);
    const body = (await this.getJson(u.toString(), { headers: { authorization: `Bearer ${this.keys.searchapiKey}` } }, signal)) as {
      visual_matches?: { title?: string; link?: string; price?: unknown }[];
    };
    return this.lensRows(body.visual_matches ?? [], titles);
  }

  // --- Retail ceiling ------------------------------------------------------------------------
  private async serperShopping(q: CompsQuery, signal: AbortSignal): Promise<Comp[]> {
    if (!this.keys.serperKey) throw new Error('not configured');
    const il = q.region === 'IL';
    const body = (await this.getJson(
      'https://google.serper.dev/shopping',
      {
        method: 'POST',
        headers: { 'X-API-KEY': this.keys.serperKey, 'content-type': 'application/json' },
        body: JSON.stringify({ q: this.query(q, il ? 'he' : 'en'), gl: il ? 'il' : 'us', hl: il ? 'iw' : 'en', num: 20 }),
      },
      signal,
    )) as { shopping?: { title?: string; price?: string; link?: string; source?: string }[] };
    const cur = il ? 'ILS' : 'USD';
    return (body.shopping ?? []).flatMap((s): Comp[] => {
      const money = parseMoney(s.price ?? null, cur);
      return s.title && money
        ? [{ source: `serper:${s.source ?? 'shop'}`, kind: 'new_retail', title: s.title, price: money.value, shipping: 0, currency: money.currency, condition: 'new', observedAt: nowIso(), url: s.link ?? null }]
        : [];
    });
  }

  // --- Used Google Shopping (eBay fallback) --------------------------------------------------
  /**
   * SearchAPI.io Google Shopping with `condition=used`. Always the US market: Google ignores the used
   * filter for gl=il and returns new shop prices (probed Phase 6A). Only rows Google marks as
   * pre-owned / used / refurbished are kept; USD rows get the IL market factor in Stage B.
   */
  private async usedShopping(q: CompsQuery, signal: AbortSignal): Promise<Comp[]> {
    if (!this.keys.searchapiKey) throw new Error('not configured');
    const u = new URL('https://www.searchapi.io/api/v1/search');
    u.searchParams.set('engine', 'google_shopping');
    u.searchParams.set('q', q.gtin ? q.gtin : this.query(q, 'en'));
    u.searchParams.set('gl', 'us');
    u.searchParams.set('hl', 'en');
    u.searchParams.set('condition', 'used');
    const body = (await this.getJson(u.toString(), { headers: { authorization: `Bearer ${this.keys.searchapiKey}` } }, signal)) as {
      shopping_results?: { title?: string; price?: string; extracted_price?: number; condition?: string; seller?: string; product_link?: string }[];
    };
    return (body.shopping_results ?? []).flatMap((x): Comp[] => {
      if (!x.title || !USED_CONDITION_RE.test(x.condition ?? '')) return [];
      const money = parseMoney(x.extracted_price ?? x.price ?? null, 'USD');
      if (!money || money.currency !== 'USD') return [];
      return [{
        source: `gshop_used:${x.seller ?? 'seller'}`,
        kind: 'active_used',
        title: x.title,
        price: money.value,
        shipping: 0,
        currency: 'USD',
        condition: x.condition ?? null,
        observedAt: nowIso(),
        url: x.product_link ?? null,
      }];
    });
  }

  // --- eBay Browse (free active listings) ----------------------------------------------------
  private async ebayAuth(signal: AbortSignal): Promise<string> {
    if (this.ebayToken && this.ebayToken.exp > Date.now() + 60_000) return this.ebayToken.token;
    if (!this.keys.ebayClientId || !this.keys.ebayClientSecret) throw new Error('not configured');
    const basic = btoa(`${this.keys.ebayClientId}:${this.keys.ebayClientSecret}`);
    const body = (await this.getJson(
      'https://api.ebay.com/identity/v1/oauth2/token',
      {
        method: 'POST',
        headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
      },
      signal,
    )) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('no token');
    this.ebayToken = { token: body.access_token, exp: Date.now() + (body.expires_in ?? 7200) * 1000 };
    return body.access_token;
  }

  private async ebayActive(q: CompsQuery, signal: AbortSignal): Promise<Comp[]> {
    const token = await this.ebayAuth(signal);
    const u = new URL('https://api.ebay.com/buy/browse/v1/item_summary/search');
    u.searchParams.set('q', q.gtin ? q.gtin : this.query(q, 'en'));
    // Used / very good / good / acceptable (exclude new & for-parts), fixed price.
    u.searchParams.set('filter', 'conditionIds:{3000|4000|5000|6000},buyingOptions:{FIXED_PRICE}');
    u.searchParams.set('limit', '50');
    const body = (await this.getJson(u.toString(), { headers: { authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' } }, signal)) as {
      itemSummaries?: {
        title?: string;
        price?: { value?: string; currency?: string };
        shippingOptions?: { shippingCost?: { value?: string } }[];
        condition?: string;
        itemWebUrl?: string;
        itemCreationDate?: string;
      }[];
    };
    return (body.itemSummaries ?? []).flatMap((it): Comp[] => {
      const price = Number(it.price?.value);
      if (!it.title || !Number.isFinite(price) || price <= 0 || it.price?.currency !== 'USD') return [];
      return [{
        source: 'ebay',
        kind: 'active_used',
        title: it.title,
        price,
        shipping: Number(it.shippingOptions?.[0]?.shippingCost?.value ?? 0) || 0,
        currency: 'USD',
        condition: it.condition ?? null,
        observedAt: it.itemCreationDate ?? nowIso(),
        url: it.itemWebUrl ?? null,
      }];
    });
  }

  // --- Sold comps (ASSUMED shape) ------------------------------------------------------------
  private async soldVendor(name: string, key: string, base: string, q: CompsQuery, signal: AbortSignal): Promise<Comp[]> {
    if (!key) throw new Error('not configured');
    const u = new URL(`${base.replace(/\/$/, '')}/v1/sold`);
    u.searchParams.set('q', this.query(q, 'en'));
    if (q.gtin) u.searchParams.set('gtin', q.gtin);
    u.searchParams.set('market', q.region === 'IL' ? 'il' : 'us');
    u.searchParams.set('days', '90');
    u.searchParams.set('limit', '40');
    const body = (await this.getJson(u.toString(), { headers: { authorization: `Bearer ${key}` } }, signal)) as {
      results?: { title?: string; price?: number; currency?: string; shipping?: number; sold_at?: string; url?: string; condition?: string }[];
    };
    return (body.results ?? []).flatMap((r): Comp[] => {
      const currency = r.currency === 'ILS' ? 'ILS' : r.currency === 'USD' ? 'USD' : null;
      if (!r.title || !currency || !(Number(r.price) > 0) || !r.sold_at) return [];
      return [{ source: name, kind: 'sold', title: r.title, price: Number(r.price), shipping: Number(r.shipping ?? 0) || 0, currency, condition: r.condition ?? null, observedAt: r.sold_at, url: r.url ?? null }];
    });
  }
}
