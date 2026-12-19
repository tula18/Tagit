/**
 * Monetization + account handlers (spec §8.2–§8.4, Settings):
 *   POST /revenuecat-webhook  (no JWT) HMAC t=…,v1=… over "<t>.<raw_body>", ±300 s → rc_apply_event
 *                             (rc_events_seen dedupe, out-of-order guard, pack +5).
 *   POST /ad-session          signed-in + attested device + not Pro → one-time 30-min ad_session nonce.
 *   GET  /admob-ssv           (no JWT) Google ECDSA (dev: HMAC) over the raw query → ad_reward_apply
 *                             (transaction_id idempotent, IL 2 views / US 1 view, 2 ad-scans/month).
 *   POST /referral-claim      signed-in referee on an attested device → referral_claim (pending until
 *                             the referee's first real scan; +2 lite each; 3 rewarded/month/referrer).
 *   POST /pro-device          { list } or { replace: old_device_id } for the 2-device Pro cap.
 *   POST /account-delete      { confirm: 'DELETE' } → Apple revoke (dev: skipped) → listings → storage
 *                             wipe (temp-scans/{uid}/, users/{uid}/, public-listings/{id}/) → auth delete.
 */
import { isServiceSkipped } from '../providers/skipped.ts';
import {
  AccountDeleteRequestSchema,
  type AccountDeleteResponse,
  type AdSessionResponse,
  adViewsPerScan,
  ENTITLEMENT_PRO,
  PRODUCT_IDS,
  ProDeviceReplaceRequestSchema,
  ReferralClaimRequestSchema,
  type ReferralClaimResponse,
} from '@tagit/shared/billing/index.ts';

import type { AttestKeyStore } from '../deviceAssertion.ts';
import { deviceIdentity, ipBucket } from '../deviceIdentity.ts';
import type { ServerEnv } from '../env.ts';
import { type AuthLookup, postHandler } from '../fn.ts';
import { corsHeaders, envFailure, errorBody, json } from '../http.ts';
import { isUuid } from '../providers/storageKeys.ts';
import type { ServerProviders } from '../providers/types.ts';
import { parseSsvQuery } from './signatures.ts';
import type { BillingStore } from './store.ts';

export interface BillingDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  store: BillingStore;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  attestKeys: AttestKeyStore;
  now?: () => number;
}

export const SSV_MAX_AGE_MS = 24 * 3600_000;
export const SSV_MAX_FUTURE_MS = 5 * 60_000;
const enc = new TextEncoder();

const currentMonth = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 7);

// --- /revenuecat-webhook -------------------------------------------------------------------------
interface RcEventBody {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  entitlement_ids?: string[] | null;
  entitlement_id?: string | null;
  product_id?: string;
  period_type?: string;
  store?: string;
  expiration_at_ms?: number | null;
  event_timestamp_ms?: number;
}

/** RevenueCat may report an anonymous id ($RCAnonymousID:…) first; the Supabase uid is in the aliases. */
export function supabaseUserId(e: RcEventBody): string | null {
  for (const c of [e.app_user_id, e.original_app_user_id, ...(e.aliases ?? [])]) if (isUuid(c)) return c!;
  return null;
}

export function createRevenueCatWebhookHandler(deps: BillingDeps) {
  return postHandler(deps.resolve, async ({ req, providers, raw, body, reply, fail }) => {
    const now = (deps.now ?? Date.now)();
    const check = await providers.billing.verifyWebhook(enc.encode(raw), req.headers.get('x-revenuecat-webhook-signature'), now);
    if (!check.valid) {
      providers.telemetry.event('rc_webhook_rejected', { reason: check.reason ?? 'bad_signature' });
      return fail(401, 'BAD_SIGNATURE', check.reason ?? 'bad_signature');
    }
    const e = (body.event ?? null) as RcEventBody | null;
    if (!e || typeof e.id !== 'string' || typeof e.type !== 'string') return fail(400, 'BAD_REQUEST', 'missing event');
    const uid = supabaseUserId(e);
    const entitlements = e.entitlement_ids ?? (e.entitlement_id ? [e.entitlement_id] : []);
    const result = await deps.store.applyRcEvent({
      eventId: e.id,
      type: e.type,
      appUserId: uid ?? String(e.app_user_id ?? ''),
      entitlement: entitlements.includes(ENTITLEMENT_PRO) ? ENTITLEMENT_PRO : null,
      productId: e.product_id ?? null,
      periodType: e.period_type ?? null,
      store: e.store ?? null,
      expiresAt: typeof e.expiration_at_ms === 'number' ? new Date(e.expiration_at_ms).toISOString() : null,
      eventTsMs: typeof e.event_timestamp_ms === 'number' ? e.event_timestamp_ms : now,
      isPack: e.product_id === PRODUCT_IDS.scan_pack_5,
    });
    providers.telemetry.event('rc_webhook', { type: e.type, result });
    // Always 200 once the signature is valid: RevenueCat retries non-2xx, and every outcome is final.
    return reply({ ok: true, result });
  });
}

// --- /ad-session ---------------------------------------------------------------------------------
export function createAdSessionHandler(deps: BillingDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    if (user.isAnonymous) return fail(403, 'AUTH_REQUIRED', 'create an account to earn ad scans');
    const device = await deviceIdentity(req, raw, env, providers, deps.attestKeys);
    if (device.trust !== 'attested' || !device.deviceKey) return fail(403, 'DEVICE_NOT_ATTESTED', 'rewarded ads need a verified device');
    if (await deps.store.hasActivePro(user.id)) return fail(409, 'PRO_AD_FREE', 'Pro is ad-free');
    if (!(await deps.rateLimit(`ad:u:${user.id}`, 3600, 10))) return fail(429, 'RATE_LIMITED', 'too many ad requests');

    const q = await deps.store.quota(user.id);
    const sameMonth = q && q.month.slice(0, 7) === currentMonth((deps.now ?? Date.now)());
    const views = sameMonth ? q.ad_views_month : 0;
    const scans = sameMonth ? q.ad_scans_month : 0;
    if (scans >= 2) return fail(429, 'AD_MONTHLY_CAP', 'monthly ad scans used');
    const s = await deps.store.issueAdSession(user.id, device.deviceKey);
    const res: AdSessionResponse = {
      ad_session: s.ad_session,
      expires_at: s.expires_at,
      user_id: user.id,
      views_per_scan: adViewsPerScan(q?.market_region ?? 'IL'),
      ad_views_month: views,
      ad_scans_month: scans,
    };
    return reply(res);
  });
}

// --- /admob-ssv (GET) ----------------------------------------------------------------------------
export function createAdMobSsvHandler(deps: BillingDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    let env: ServerEnv;
    let providers: ServerProviders;
    try {
      ({ env, providers } = deps.resolve());
    } catch (e) {
      return envFailure(e);
    }
    const reply = (b: unknown, status = 200) => json(b, status, env.appEnv);
    if (req.method !== 'GET') return reply(errorBody('METHOD_NOT_ALLOWED', 'use GET'), 405);
    try {
      // The RAW query string exactly as sent (never re-encode: the signature covers these bytes).
      const rawQuery = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
      const q = parseSsvQuery(rawQuery);
      if (!q) return reply(errorBody('BAD_REQUEST', 'unsigned callback'), 400);
      if (!(await providers.ads.verifySsv(rawQuery))) {
        providers.telemetry.event('ssv_rejected', { reason: 'bad_signature' });
        return reply(errorBody('BAD_SIGNATURE', 'signature check failed'), 403);
      }
      const now = (deps.now ?? Date.now)();
      const ts = Number(q.params.get('timestamp'));
      // Stale / far-future callbacks are answered 200 so Google stops retrying, but never rewarded.
      if (!Number.isFinite(ts) || now - ts > SSV_MAX_AGE_MS || ts - now > SSV_MAX_FUTURE_MS) {
        providers.telemetry.event('ssv_rejected', { reason: 'stale' });
        return reply({ ok: false, reason: 'stale' });
      }
      const tx = q.params.get('transaction_id');
      const uid = q.params.get('user_id');
      const adSession = q.params.get('custom_data');
      // Google's console "verify URL" test callbacks carry no user: acknowledge, reward nothing.
      if (!tx || !uid || !adSession || !isUuid(uid)) return reply({ ok: false, reason: 'missing_fields' });
      const r = await deps.store.applyAdReward(tx, uid, adSession, new Date(ts).toISOString());
      providers.telemetry.event('ssv_reward', { status: r.status });
      return reply({ ok: true, ...r });
    } catch (e) {
      if (isServiceSkipped(e)) return reply({ ...errorBody(e.code, e.message), service: e.service }, 503);
      providers.telemetry.error(e, { fn: '/admob-ssv' });
      return reply(errorBody('INTERNAL', 'unexpected error'), 500);
    }
  };
}

// --- /referral-claim -----------------------------------------------------------------------------
export function createReferralClaimHandler(deps: BillingDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    if (user.isAnonymous) return fail(403, 'AUTH_REQUIRED', 'create an account to claim the invite');
    const parsed = ReferralClaimRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', 'invalid referral code');
    const device = await deviceIdentity(req, raw, env, providers, deps.attestKeys);
    if (device.trust !== 'attested' || !device.deviceKey) return fail(403, 'DEVICE_NOT_ATTESTED', 'referrals need a verified device');
    if (!(await deps.rateLimit(`referral:u:${user.id}`, 3600, 5))) return fail(429, 'RATE_LIMITED', 'too many attempts');
    const r = await deps.store.claimReferral(user.id, parsed.data.code, device.deviceKey, await ipBucket(req, env.get('DEVICE_KEY_PEPPER')));
    providers.telemetry.event('referral_claim', { status: r.status, reason: r.reason });
    const res: ReferralClaimResponse = { status: r.status, reason: r.reason };
    return reply(res);
  });
}

// --- /pro-device ---------------------------------------------------------------------------------
export function createProDeviceHandler(deps: BillingDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    if (body.action === 'list') return reply({ devices: await deps.store.proDevices(user.id) });
    const parsed = ProDeviceReplaceRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', 'old_device_id required');
    const device = await deviceIdentity(req, raw, env, providers, deps.attestKeys);
    if (!device.deviceKey) return fail(403, 'DEVICE_UNKNOWN', 'this device could not be identified');
    const r = await deps.store.proDeviceReplace(user.id, device.deviceKey, parsed.data.old_device_id);
    if (r === 'swap_limit') return fail(429, 'PRO_DEVICE_SWAP_LIMIT', 'one device swap per 30 days');
    if (r === 'not_found') return fail(404, 'NOT_FOUND', 'device not found');
    return reply({ ok: true, devices: await deps.store.proDevices(user.id) });
  });
}

// --- /account-delete -----------------------------------------------------------------------------
export const SUBSCRIPTION_NOTICE =
  'Deleting your account does not cancel an App Store or Google Play subscription. Cancel it in your store account settings.';

export function createAccountDeleteHandler(deps: BillingDeps) {
  return postHandler(deps.resolve, async ({ req, providers, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    if (!AccountDeleteRequestSchema.safeParse(body).success) return fail(400, 'CONFIRM_REQUIRED', 'type DELETE to confirm');
    const uid = user.id;
    const hadPro = await deps.store.hasActivePro(uid);

    // Apple requires token revocation for Sign in with Apple accounts (dev adapter logs and skips).
    await providers.auth.revokeAppleToken(uid);
    const listingIds = await deps.store.deleteListings(uid);
    let removed = 0;
    for (const prefix of [`temp-scans/${uid}/`, `users/${uid}/`, ...listingIds.map((id) => `public-listings/${id}/`)]) {
      removed += await providers.storage.deletePrefix(prefix);
    }
    await deps.store.deleteAuthUser(uid); // cascades profiles, scans, quotas, entitlements, chats …
    providers.telemetry.event('account_deleted', { listings: listingIds.length, storage_objects_removed: removed });
    const res: AccountDeleteResponse = { deleted: true, storage_objects_removed: removed, subscription_notice: hadPro ? SUBSCRIPTION_NOTICE : null };
    return reply(res);
  });
}
