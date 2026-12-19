/**
 * dev-tools: server side of the hidden Dev Menu (spec §3.4.1).
 * Returns 404 unless APP_ENV=dev — checked before anything else, including env validation,
 * so a beta/prod deployment never reveals that the function exists.
 *
 *   GET  → { app_env, adapters, settings }
 *   POST { action: 'set', patch: Partial<DevSettings> } → { settings }
 *   POST { action: 'cleanup-temp-scans' } → { removed }  (hourly pg_cron emulation of the R2 24h temp rule)
 *   POST { action: 'mock-oauth', provider: 'apple'|'google' } → { mode: 'linked' } | { mode: 'otp', token_hash }
 *        Dev stand-in for Sign in with Apple / Google: links the caller's anonymous user to a
 *        deterministic mock identity, or signs into it via a one-time magic-link token.
 *   POST { action: 'billing-plan', plan: 'free'|'pro_monthly'|'pro_annual'|'trial' }
 *   POST { action: 'billing-event', type: RC event type }   ← both HMAC-sign a simulated RevenueCat
 *        event and POST it to the local /revenuecat-webhook (the real verification + DB path).
 *   POST { action: 'grant-pack' } → signed NON_RENEWING_PURCHASE of the 5-scan pack (+5).
 *   POST { action: 'reset-quotas', what: 'lifetime'|'monthly'|'ad'|'referral'|'pro'|'all' }
 *   POST { action: 'seed-price-catalog' } → { seeded }  (dev Price Check catalog → item_cache, IL + US)
 *   POST { action: 'simulate-ad-reward', ad_session } → MockAdAdapter: dev-HMAC-signed SSV callback
 *        to the local /admob-ssv (or { no_fill: true } when the ad_no_fill toggle is on).
 * Billing actions act on the caller (Authorization bearer); 'set' with market_region also moves the
 * caller's scan_quotas.market_region so the IL 2-ad / US 1-ad rule follows the toggle.
 */
import { DEV_MOCK_SCENARIOS, type DevMockScenario, resolveServerAppEnv } from '@tagit/shared/env.ts';

import type { EnvLookup } from '../_shared/env.ts';
import { corsHeaders, envFailure, errorBody, json } from '../_shared/http.ts';
import { LocalStorageAdapter } from '../_shared/providers/dev/localStorage.ts';
import { describeProviders, getProviders } from '../_shared/providers/index.ts';

export const TEMP_SCAN_TTL_MS = 24 * 3600_000;

export interface DevSettings {
  scenario: DevMockScenario;
  latency_ms: number;
  ai_hard_failure: boolean;
  attestation_tier: 'strong' | 'degraded' | 'emulator';
  ad_no_fill: boolean;
  market_region: 'IL' | 'US';
}

export interface DevSettingsStore {
  get(): Promise<DevSettings>;
  update(patch: Partial<DevSettings>): Promise<DevSettings>;
}

const TIERS = ['strong', 'degraded', 'emulator'] as const;
const REGIONS = ['IL', 'US'] as const;

/** Strict patch validation: unknown keys or bad values are rejected, never ignored. */
export function parsePatch(input: unknown): { ok: true; patch: Partial<DevSettings> } | { ok: false; message: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, message: 'patch must be an object' };
  const patch: Partial<DevSettings> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    switch (key) {
      case 'scenario':
        if (!(DEV_MOCK_SCENARIOS as readonly unknown[]).includes(value)) return { ok: false, message: `invalid scenario` };
        patch.scenario = value as DevMockScenario;
        break;
      case 'latency_ms':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10_000) {
          return { ok: false, message: 'latency_ms must be an integer 0..10000' };
        }
        patch.latency_ms = value;
        break;
      case 'ai_hard_failure':
      case 'ad_no_fill':
        if (typeof value !== 'boolean') return { ok: false, message: `${key} must be boolean` };
        patch[key] = value;
        break;
      case 'attestation_tier':
        if (!(TIERS as readonly unknown[]).includes(value)) return { ok: false, message: 'invalid attestation_tier' };
        patch.attestation_tier = value as DevSettings['attestation_tier'];
        break;
      case 'market_region':
        if (!(REGIONS as readonly unknown[]).includes(value)) return { ok: false, message: 'invalid market_region' };
        patch.market_region = value as DevSettings['market_region'];
        break;
      default:
        return { ok: false, message: `unknown setting ${key}` };
    }
  }
  return { ok: true, patch };
}

export const DEV_PLANS = ['free', 'pro_monthly', 'pro_annual', 'trial'] as const;
export type DevPlan = (typeof DEV_PLANS)[number];
export const RC_EVENT_TYPES = ['INITIAL_PURCHASE', 'RENEWAL', 'CANCELLATION', 'UNCANCELLATION', 'BILLING_ISSUE', 'EXPIRATION', 'NON_RENEWING_PURCHASE'] as const;
export type RcEventType = (typeof RC_EVENT_TYPES)[number];
export const RESET_WHAT = ['lifetime', 'monthly', 'ad', 'referral', 'pro', 'price_check', 'all'] as const;
export type ResetWhat = (typeof RESET_WHAT)[number];

const DAY_MS = 86_400_000;

/** Builds a RevenueCat-shaped webhook body (api_version 1.0) for the Dev Menu's simulated events. */
export function simulatedRcEvent(
  uid: string,
  type: RcEventType,
  opts: { product?: string; trial?: boolean; nowMs: number; seq: string },
): Record<string, unknown> {
  const pack = type === 'NON_RENEWING_PURCHASE';
  const product = opts.product ?? (pack ? 'tagit_scan_pack_5' : 'tagit_pro_annual');
  const days = opts.trial ? 7 : product === 'tagit_pro_monthly' ? 30 : 365;
  const expires = type === 'EXPIRATION' ? opts.nowMs - 1000 : opts.nowMs + days * DAY_MS;
  return {
    api_version: '1.0',
    event: {
      id: `dev-${type.toLowerCase()}-${opts.seq}`,
      type,
      app_user_id: uid,
      original_app_user_id: uid,
      aliases: [uid],
      entitlement_ids: pack ? null : ['pro'],
      product_id: product,
      period_type: opts.trial ? 'TRIAL' : 'NORMAL',
      store: 'APP_STORE',
      environment: 'SANDBOX',
      expiration_at_ms: pack ? null : expires,
      event_timestamp_ms: opts.nowMs,
    },
  };
}

/** Plan toggle → the event sequence that puts the caller on that plan. */
export function planEvents(plan: DevPlan): { type: RcEventType; product?: string; trial?: boolean }[] {
  switch (plan) {
    case 'free':
      return [{ type: 'EXPIRATION' }];
    case 'pro_monthly':
      return [{ type: 'INITIAL_PURCHASE', product: 'tagit_pro_monthly' }];
    case 'pro_annual':
      return [{ type: 'INITIAL_PURCHASE', product: 'tagit_pro_annual' }];
    case 'trial':
      return [{ type: 'INITIAL_PURCHASE', product: 'tagit_pro_annual', trial: true }];
  }
}

/** Server-side effects of the billing actions (service-role + local HTTP in index.ts; fakes in tests). */
export interface DevBilling {
  callerId(req: Request): Promise<string | null>;
  /** Signs with DEV_RC_WEBHOOK_SECRET and POSTs to /revenuecat-webhook; returns its JSON. */
  sendRcEvent(body: Record<string, unknown>): Promise<unknown>;
  /** Signs with DEV_SSV_SIGNING_SECRET and GETs /admob-ssv; returns its JSON. */
  sendSsv(uid: string, adSession: string, nowMs: number): Promise<unknown>;
  resetQuotas(uid: string, what: ResetWhat): Promise<void>;
  setRegion(uid: string, region: 'IL' | 'US'): Promise<void>;
}

export type MockOAuthResult = { mode: 'linked' } | { mode: 'otp'; token_hash: string; email: string };
export type MockOAuth = (req: Request, provider: 'apple' | 'google') => Promise<MockOAuthResult>;

export function createDevToolsHandler(deps: {
  env: EnvLookup;
  store: () => DevSettingsStore;
  now?: () => number;
  mockOAuth?: MockOAuth;
  billing?: DevBilling;
  /** Upserts the dev Price Check catalog (fixtures + PRICE_CATALOG) into item_cache; returns rows written. */
  seedCatalog?: () => Promise<number>;
}) {
  return async (req: Request): Promise<Response> => {
    // 1. Hard gate: anything but an explicit APP_ENV=dev is a 404 (missing APP_ENV = prod).
    let appEnv;
    try {
      appEnv = resolveServerAppEnv(deps.env('APP_ENV'));
    } catch {
      return new Response('Not Found', { status: 404 });
    }
    if (appEnv !== 'dev') return new Response('Not Found', { status: 404 });

    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    let adapters;
    let storage;
    try {
      const { providers } = getProviders(deps.env);
      adapters = describeProviders(providers);
      storage = providers.storage;
    } catch (e) {
      return envFailure(e);
    }

    const store = deps.store();
    if (req.method === 'GET') {
      return json({ app_env: appEnv, adapters, settings: await store.get() }, 200, appEnv);
    }
    if (req.method !== 'POST') return json(errorBody('METHOD_NOT_ALLOWED', 'use GET or POST'), 405, appEnv);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json(errorBody('BAD_JSON', 'body must be JSON'), 400, appEnv);
    }
    const { action, patch } = (body ?? {}) as { action?: unknown; patch?: unknown };
    if (action === 'cleanup-temp-scans') {
      if (!(storage instanceof LocalStorageAdapter)) return json(errorBody('UNSUPPORTED', 'local storage only'), 400, appEnv);
      const removed = await storage.deleteTempOlderThan((deps.now ?? Date.now)() - TEMP_SCAN_TTL_MS);
      return json({ removed }, 200, appEnv);
    }
    if (action === 'mock-oauth') {
      const provider = (body as { provider?: unknown }).provider;
      if (provider !== 'apple' && provider !== 'google') return json(errorBody('INVALID_PROVIDER', 'provider must be apple or google'), 400, appEnv);
      if (!deps.mockOAuth) return json(errorBody('UNSUPPORTED', 'mock oauth not wired'), 400, appEnv);
      return json(await deps.mockOAuth(req, provider), 200, appEnv);
    }
    if (action === 'seed-price-catalog') {
      if (!deps.seedCatalog) return json(errorBody('UNSUPPORTED', 'catalog seeding not wired'), 400, appEnv);
      return json({ seeded: await deps.seedCatalog() }, 200, appEnv);
    }
    const now = (deps.now ?? Date.now)();
    const b = body as Record<string, unknown>;
    if (['billing-plan', 'billing-event', 'grant-pack', 'reset-quotas', 'simulate-ad-reward'].includes(String(action))) {
      if (!deps.billing) return json(errorBody('UNSUPPORTED', 'billing simulation not wired'), 400, appEnv);
      const uid = await deps.billing.callerId(req);
      if (!uid) return json(errorBody('UNAUTHORIZED', 'sign in first'), 401, appEnv);
      const seq = `${now}-${crypto.randomUUID().slice(0, 8)}`;
      const send = (type: RcEventType, o: { product?: string; trial?: boolean } = {}) =>
        deps.billing!.sendRcEvent(simulatedRcEvent(uid, type, { ...o, nowMs: now, seq }));

      if (action === 'billing-plan') {
        if (!(DEV_PLANS as readonly unknown[]).includes(b.plan)) return json(errorBody('INVALID_PLAN', `plan must be one of ${DEV_PLANS.join(', ')}`), 400, appEnv);
        const results = [];
        for (const e of planEvents(b.plan as DevPlan)) results.push(await send(e.type, e));
        return json({ plan: b.plan, results }, 200, appEnv);
      }
      if (action === 'billing-event') {
        if (!(RC_EVENT_TYPES as readonly unknown[]).includes(b.type)) return json(errorBody('INVALID_EVENT', 'unknown RevenueCat event type'), 400, appEnv);
        return json({ result: await send(b.type as RcEventType, { trial: b.trial === true }) }, 200, appEnv);
      }
      if (action === 'grant-pack') return json({ result: await send('NON_RENEWING_PURCHASE') }, 200, appEnv);
      if (action === 'reset-quotas') {
        if (!(RESET_WHAT as readonly unknown[]).includes(b.what)) return json(errorBody('INVALID_RESET', `what must be one of ${RESET_WHAT.join(', ')}`), 400, appEnv);
        await deps.billing.resetQuotas(uid, b.what as ResetWhat);
        return json({ reset: b.what }, 200, appEnv);
      }
      // simulate-ad-reward
      if ((await store.get()).ad_no_fill) return json({ no_fill: true }, 200, appEnv);
      if (typeof b.ad_session !== 'string' || !/^[0-9a-f]{32}$/.test(b.ad_session)) return json(errorBody('BAD_REQUEST', 'ad_session required'), 400, appEnv);
      return json({ result: await deps.billing.sendSsv(uid, b.ad_session, now) }, 200, appEnv);
    }

    const supported = 'set, cleanup-temp-scans, mock-oauth, seed-price-catalog, billing-plan, billing-event, grant-pack, reset-quotas, simulate-ad-reward';
    if (action !== 'set') return json(errorBody('UNKNOWN_ACTION', `supported actions: ${supported}`), 400, appEnv);
    const parsed = parsePatch(patch);
    if (!parsed.ok) return json(errorBody('INVALID_PATCH', parsed.message), 400, appEnv);
    if (parsed.patch.market_region && deps.billing) {
      const uid = await deps.billing.callerId(req);
      if (uid) await deps.billing.setRegion(uid, parsed.patch.market_region);
    }
    return json({ settings: await store.update(parsed.patch) }, 200, appEnv);
  };
}
