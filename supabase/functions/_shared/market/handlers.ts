/**
 * Tagit Market handlers (spec §9.3, §10):
 *   POST /listing-publish  publish gate → caps → scan snapshot → Guideline 1.2 HE/EN filter →
 *                          cross-account dHash (similar_photos) → broker score → 500 m grid snap →
 *                          photos promoted to public-listings/{id}/ → atomic create_listing.
 *   POST /listing-renew    1-tap +30 days.
 *   POST /listing-report   attested-device weighted report; corroborated auto-hide (72h restore by cron).
 *   POST /market-feed      { lat, lng, radius_km } feed with Israel-wide fallback, or { listing_id }
 *                          detail, or { mine: true } (My Listings, every status).
 *   POST /chat-notify      push the recipient of a just-sent chat message (PushAdapter).
 */
import { highCloneClass } from '@tagit/shared/pricing/badgeEligible.ts';
import type { Category } from '@tagit/shared/pricing/types.ts';
import { moderateText } from '@tagit/shared/market/moderation.ts';
import { snapToGrid } from '@tagit/shared/market/geo.ts';
import {
  type FeedListing,
  type ListingDetail,
  ListingPublishRequestSchema,
  type ListingPublishResponse,
  ListingRenewRequestSchema,
  ListingReportRequestSchema,
  MarketFeedQuerySchema,
  type MyListing,
} from '@tagit/shared/schemas/marketApi.ts';

import type { AttestKeyStore } from '../deviceAssertion.ts';
import { deviceIdentity, ipBucket } from '../deviceIdentity.ts';
import type { ServerEnv } from '../env.ts';
import { type AuthLookup, postHandler } from '../fn.ts';
import { publicListingKey } from '../providers/storageKeys.ts';
import type { ServerProviders } from '../providers/types.ts';
import { type FeedRow, type ListingRow, MarketRpcError, type MarketStore } from './store.ts';

export interface MarketDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  store: MarketStore;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  attestKeys: AttestKeyStore;
  newId?: () => string;
}

export const FIRST_PUBLISH_MIN_AGE_H = 24;
export const BROKER_REVIEW_SCORE = 60;
export const STOLEN_PHOTO_SELLERS = 3;
const FEED_PAGE = 30;

const CAP_STATUS: Record<string, [number, string]> = {
  cap_active: [429, 'CAP_ACTIVE'],
  cap_daily: [429, 'CAP_DAILY'],
  cap_first_week: [429, 'CAP_FIRST_WEEK'],
};

function allowlisted(env: ServerEnv, email: string | null | undefined): boolean {
  const allow = (env.get('APP_REVIEW_ALLOWLIST_EMAILS') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return !!email && allow.includes(email.toLowerCase());
}

const cloneCheck = (r: Pick<ListingRow, 'snap_brand' | 'snap_model' | 'snap_category'>) =>
  (r.snap_brand ?? '').toLowerCase() === 'apple' ||
  highCloneClass({ brand: r.snap_brand, model: r.snap_model, category: r.snap_category as Category }) !== null;

export function createListingPublishHandler(deps: MarketDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    if (user.isAnonymous) return fail(403, 'AUTH_REQUIRED', 'create an account to publish');
    const parsed = ListingPublishRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'invalid body');
    const p = parsed.data;

    const device = await deviceIdentity(req, raw, env, providers, deps.attestKeys);
    const reviewer = allowlisted(env, user.email);
    const gate = await deps.store.publishGate(user.id, device.deviceKey);

    // First-publish gate (spec §9.3): account age ≥ 24h, ≥ 1 completed scan, attested device.
    if (gate.total === 0 && !reviewer) {
      if (gate.account_age_hours < FIRST_PUBLISH_MIN_AGE_H) return fail(403, 'GATE_ACCOUNT_AGE', 'new accounts can publish after 24 hours');
      if (gate.completed_scans < 1) return fail(403, 'GATE_NEEDS_SCAN', 'complete a scan first');
      if (device.trust !== 'attested' || gate.device_trust !== 'attested') return fail(403, 'GATE_DEVICE', 'device not verified');
    }
    if (gate.active >= gate.max_active) return fail(429, 'CAP_ACTIVE', String(gate.max_active));
    if (gate.last_24h >= gate.max_daily) return fail(429, 'CAP_DAILY', String(gate.max_daily));

    const scan = await deps.store.getScan(p.scan_id, user.id);
    if (!scan) return fail(404, 'NOT_FOUND', 'scan not found');
    if (scan.status !== 'complete' || !scan.valuation || !scan.stage_a) return fail(409, 'SCAN_NOT_READY', 'value the item first');
    if (scan.valuation.marketBlocked || !scan.stage_a.safety_ok || !scan.stage_a.is_sellable_item) {
      return fail(422, 'LISTING_REJECTED', 'item not allowed on Tagit Market');
    }
    if (await deps.store.liveListingForScan(scan.id)) return fail(409, 'ALREADY_LISTED', 'this item is already listed');

    // Guideline 1.2 filter (title + description; Stage A labels too, so a renamed listing can't hide it).
    const mod = moderateText(p.title, p.description, scan.stage_a.brand, scan.stage_a.model);
    if (mod.verdict === 'reject') {
      providers.telemetry.event('listing_rejected', { reason: 'guideline_1_2', terms: mod.hits.map((h) => h.term) });
      return fail(422, 'LISTING_REJECTED', 'listing contains prohibited items');
    }
    const review: string[] = mod.verdict === 'queue' ? ['guideline_1_2_queue'] : [];

    // Cross-account stolen photos: same photo (dist ≤ 6) under other sellers.
    if (scan.front_dhash) {
      const others = new Set((await deps.store.similarPhotos(scan.front_dhash)).filter((s) => s.owner_id !== user.id).map((s) => s.owner_id));
      if (others.size >= STOLEN_PHOTO_SELLERS) {
        await deps.store.addAbuseStrike(user.id, device.deviceKey);
        providers.telemetry.event('listing_rejected', { reason: 'stolen_photos', sellers: others.size });
        return fail(422, 'LISTING_REJECTED', 'photos already used by other sellers');
      }
      if (others.size > 0) review.push('similar_photos');
    }

    const median = scan.valuation.fairPrice ?? 0;
    const broker = await deps.store.brokerScore({
      userId: user.id,
      category: scan.stage_a.category,
      description: p.description,
      stockPhoto: scan.stage_a.is_screen_or_stock_photo,
      contactCues: mod.contactCues.length > 0,
      priceRatio: median > 0 ? p.asking_price / median : 1,
    });
    if (broker >= BROKER_REVIEW_SCORE) review.push('broker_score');

    // Photos → public-listings/{id}/{i}.webp (front first; the scan already dropped mismatched extras on save).
    const id = deps.newId ? deps.newId() : crypto.randomUUID();
    const keep = scan.stage_a.photos_match_same_item ? scan.photo_paths : scan.photo_paths.slice(0, 1);
    const photoPaths: string[] = [];
    try {
      for (const [i, from] of keep.entries()) {
        const to = publicListingKey(id, i);
        await providers.storage.copy(from, to);
        photoPaths.push(to);
      }
    } catch (e) {
      providers.telemetry.error(e, { fn: 'listing-publish', step: 'promote' });
      if (photoPaths.length) await providers.storage.deletePrefix(`public-listings/${id}/`).catch(() => 0);
      return fail(409, 'RETAKE_REQUIRED', 'scan photos are no longer available');
    }

    const snapped = snapToGrid(p.lat, p.lng);
    const moderation = review.length ? 'pending' : 'approved';
    let badge: ListingPublishResponse['badge'];
    try {
      badge = await deps.store.createListing({
        id,
        userId: user.id,
        scanId: scan.id,
        title: p.title,
        description: p.description,
        price: p.asking_price,
        currency: scan.currency,
        city: p.city,
        lat: snapped.lat,
        lng: snapped.lng,
        photoPaths,
        moderation,
        brokerScore: broker,
        caps: { active: gate.max_active, daily: gate.max_daily, firstWeek: gate.max_first_week },
      });
    } catch (e) {
      await providers.storage.deletePrefix(`public-listings/${id}/`).catch(() => 0);
      if (e instanceof MarketRpcError && CAP_STATUS[e.code]) {
        const [status, code] = CAP_STATUS[e.code]!;
        return fail(status, code, String(e.code === 'cap_active' ? gate.max_active : e.code === 'cap_daily' ? gate.max_daily : gate.max_first_week));
      }
      if (e instanceof MarketRpcError && e.code === 'scan_not_ready') return fail(409, 'SCAN_NOT_READY', 'value the item first');
      throw e;
    }
    providers.telemetry.event('listing_published', { moderation, review, broker, badge });
    const res: ListingPublishResponse = { listingId: id, moderation, badge, city: p.city };
    return reply(res);
  });
}

export function createListingRenewHandler(deps: MarketDeps) {
  return postHandler(deps.resolve, async ({ req, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user || user.isAnonymous) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = ListingRenewRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', 'listing_id must be a UUID');
    const gate = await deps.store.publishGate(user.id, null);
    try {
      const expiresAt = await deps.store.renew(user.id, parsed.data.listing_id, gate.max_active);
      return reply({ listingId: parsed.data.listing_id, expiresAt });
    } catch (e) {
      if (e instanceof MarketRpcError) {
        if (e.code === 'listing_not_found') return fail(404, 'NOT_FOUND', 'listing not found');
        if (e.code === 'listing_not_renewable') return fail(409, 'NOT_RENEWABLE', 'listing cannot be renewed');
        if (e.code === 'cap_active') return fail(429, 'CAP_ACTIVE', String(gate.max_active));
      }
      throw e;
    }
  });
}

export function createListingReportHandler(deps: MarketDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = ListingReportRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', 'invalid report');
    if (!(await deps.rateLimit(`report:u:${user.id}`, 86400, 20))) return fail(429, 'RATE_LIMITED', 'too many reports');

    const device = await deviceIdentity(req, raw, env, providers, deps.attestKeys);
    // Unattested / unknown devices still report (weight 0.1); each gets a per-user pseudo key so the
    // one-report-per-device rule can't be dodged by omitting headers.
    const deviceKey = device.deviceKey ?? `nodevice:${user.id}`;
    const bucket = await ipBucket(req, env.get('DEVICE_KEY_PEPPER'));
    try {
      const r = await deps.store.report({
        listingId: parsed.data.listing_id,
        reporterId: user.id,
        deviceKey,
        category: parsed.data.category,
        ipBucket: bucket,
        note: parsed.data.note ?? null,
      });
      providers.telemetry.event('listing_reported', { category: parsed.data.category, weight: r.weight, hidden: r.hidden });
      // The reporter only learns the report was received — never its weight.
      return reply({ received: true });
    } catch (e) {
      if (e instanceof MarketRpcError) {
        if (e.code === 'listing_not_found') return fail(404, 'NOT_FOUND', 'listing not found');
        if (e.code === 'already_reported') return reply({ received: true });
        if (e.code === 'cannot_report_own') return fail(400, 'OWN_LISTING', 'you cannot report your own listing');
      }
      throw e;
    }
  });
}

function feedItem(r: FeedRow, providers: ServerProviders, viewer: string): FeedListing {
  return {
    id: r.id,
    title: r.title,
    askingPrice: r.asking_price,
    currency: r.currency,
    category: r.category as Category,
    city: r.city,
    distanceKm: Math.round(r.distance_km * 10) / 10,
    badge: r.badge,
    liveVerified: r.live_verified,
    photoUrl: providers.storage.publicUrl(r.photo_path),
    createdAt: r.created_at,
    fallback: r.fallback,
    mine: r.user_id === viewer,
  };
}

function detailFrom(r: ListingRow, providers: ServerProviders, viewer: string, distanceKm: number): ListingDetail {
  return {
    id: r.id,
    title: r.title,
    askingPrice: r.asking_price,
    currency: r.currency,
    category: r.snap_category as Category,
    city: r.city,
    distanceKm,
    badge: r.fair_price_badge,
    liveVerified: r.snap_live_verified,
    photoUrl: providers.storage.publicUrl(r.photo_paths[0]!),
    createdAt: r.created_at,
    fallback: false,
    mine: r.user_id === viewer,
    description: r.description,
    photoUrls: r.photo_paths.map((k) => providers.storage.publicUrl(k)),
    sellerId: r.user_id,
    snap: { p25: r.snap_p25, median: r.snap_median, p75: r.snap_p75, brand: r.snap_brand, model: r.snap_model, condition: r.snap_condition },
    status: r.status,
    highClone: cloneCheck(r),
  };
}

function myListing(r: ListingRow, providers: ServerProviders): MyListing {
  return {
    ...detailFrom(r, providers, r.user_id, 0),
    moderation: r.moderation_status,
    expiresAt: r.expires_at,
    soldPrice: r.sold_price,
    crossPosted: r.cross_posted_platforms,
  };
}

export function createMarketFeedHandler(deps: MarketDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const bucket = await ipBucket(req, env.get('DEVICE_KEY_PEPPER'));
    if (!(await deps.rateLimit(`market:ip:${bucket}`, 60, 120))) return fail(429, 'RATE_LIMITED', 'slow down');

    if (body.mine === true) {
      const rows = await deps.store.myListings(user.id);
      return reply({ listings: rows.map((r) => myListing(r, providers)) });
    }

    if (typeof body.listing_id === 'string') {
      const r = await deps.store.listing(body.listing_id);
      const visible =
        r &&
        (r.user_id === user.id ||
          (r.status === 'active' && r.moderation_status === 'approved' && Date.parse(r.expires_at) > Date.now() && !(await deps.store.blockedBetween(user.id, r.user_id))));
      if (!r || !visible) return fail(404, 'NOT_FOUND', 'listing unavailable');
      const lat = typeof body.lat === 'number' ? body.lat : null;
      const lng = typeof body.lng === 'number' ? body.lng : null;
      const km = lat !== null && lng !== null ? haversine(lat, lng, r.lat, r.lng) : 0;
      return reply({ listing: detailFrom(r, providers, user.id, Math.round(km * 10) / 10) });
    }

    const parsed = MarketFeedQuerySchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'invalid query');
    const q = parsed.data;
    const rows = await deps.store.feed({
      viewer: user.id,
      lat: q.lat,
      lng: q.lng,
      radiusKm: q.radius_km,
      category: q.category ?? null,
      q: q.q ?? null,
      limit: FEED_PAGE + 1,
      offset: q.offset,
    });
    const page = rows.slice(0, FEED_PAGE);
    return reply({ listings: page.map((r) => feedItem(r, providers, user.id)), nextOffset: rows.length > FEED_PAGE ? q.offset + FEED_PAGE : null });
  });
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function createChatNotifyHandler(deps: MarketDeps) {
  return postHandler(deps.resolve, async ({ req, providers, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const id = typeof body.message_id === 'number' && Number.isSafeInteger(body.message_id) ? body.message_id : null;
    if (!id) return fail(400, 'BAD_REQUEST', 'message_id must be an integer');
    if (!(await deps.rateLimit(`chatpush:u:${user.id}`, 60, 20))) return fail(429, 'RATE_LIMITED', 'slow down');
    const t = await deps.store.threadForNotify(id);
    if (!t || t.sender_id !== user.id) return fail(404, 'NOT_FOUND', 'message not found');
    if (t.blocked) return reply({ sent: 0 });
    const tokens = await deps.store.pushTokens(t.recipient_id);
    if (tokens.length) {
      await providers.push.send(tokens, {
        title: t.listing_title,
        body: t.body.length > 120 ? `${t.body.slice(0, 117)}…` : t.body,
        data: { type: 'chat', threadId: t.thread_id },
      });
    }
    return reply({ sent: tokens.length });
  });
}
