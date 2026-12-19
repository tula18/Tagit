/** Market persistence behind an interface (service-role Supabase in production, in-memory in tests). */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Currency } from '@tagit/shared/pricing/types.ts';
import type { StageA } from '@tagit/shared/schemas/stageA.ts';

export interface PublishGate {
  pro: boolean;
  max_active: number;
  max_daily: number;
  max_first_week: number;
  active: number;
  last_24h: number;
  total: number;
  account_age_hours: number;
  completed_scans: number;
  device_trust: string | null;
}

export interface MarketScan {
  id: string;
  status: string;
  currency: Currency;
  photo_paths: string[];
  front_dhash: string | null;
  stage_a: StageA | null;
  valuation: { fairPrice?: number; marketBlocked?: boolean; badge?: { eligible: boolean; failed: string[] } } | null;
}

export interface CreateListingInput {
  id: string;
  userId: string;
  scanId: string;
  title: string;
  description: string;
  price: number;
  currency: Currency;
  city: string;
  lat: number;
  lng: number;
  photoPaths: string[];
  moderation: 'approved' | 'pending';
  brokerScore: number;
  caps: { active: number; daily: number; firstWeek: number };
}

export interface FeedRow {
  id: string;
  user_id: string;
  title: string;
  asking_price: number;
  currency: Currency;
  category: string;
  city: string;
  photo_path: string;
  badge: 'great_deal' | 'fair' | 'none';
  live_verified: boolean;
  created_at: string;
  distance_km: number;
  fallback: boolean;
}

export interface ListingRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  asking_price: number;
  currency: Currency;
  snap_category: string;
  snap_brand: string | null;
  snap_model: string | null;
  snap_condition: string;
  snap_p25: number;
  snap_median: number;
  snap_p75: number;
  snap_live_verified: boolean;
  fair_price_badge: 'great_deal' | 'fair' | 'none';
  city: string;
  lat: number;
  lng: number;
  photo_paths: string[];
  status: 'draft' | 'active' | 'sold' | 'expired' | 'removed';
  moderation_status: 'pending' | 'approved' | 'rejected' | 'hidden_auto';
  expires_at: string;
  created_at: string;
  sold_price: number | null;
  cross_posted_platforms: string[];
}

/** Postgres raise codes surfaced by the RPCs (raise exception '<code>'). */
export class MarketRpcError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface MarketStore {
  publishGate(userId: string, deviceKey: string | null): Promise<PublishGate>;
  getScan(scanId: string, userId: string): Promise<MarketScan | null>;
  liveListingForScan(scanId: string): Promise<string | null>;
  similarPhotos(dhashSigned: string): Promise<{ owner_id: string; listing_id: string | null; dist: number }[]>;
  brokerScore(i: { userId: string; category: string; description: string; stockPhoto: boolean; contactCues: boolean; priceRatio: number }): Promise<number>;
  createListing(i: CreateListingInput): Promise<'great_deal' | 'fair' | 'none'>;
  addAbuseStrike(userId: string, deviceKey: string | null): Promise<void>;
  renew(userId: string, listingId: string, maxActive: number): Promise<string>;
  report(i: { listingId: string; reporterId: string; deviceKey: string; category: string; ipBucket: string; note: string | null }): Promise<{ weight: number; hidden: boolean }>;
  feed(i: { viewer: string; lat: number; lng: number; radiusKm: number; category: string | null; q: string | null; limit: number; offset: number }): Promise<FeedRow[]>;
  listing(id: string): Promise<ListingRow | null>;
  myListings(userId: string): Promise<ListingRow[]>;
  blockedBetween(a: string, b: string): Promise<boolean>;
  pushTokens(userId: string): Promise<string[]>;
  threadForNotify(messageId: number): Promise<{ thread_id: string; sender_id: string; recipient_id: string; listing_title: string; body: string; blocked: boolean } | null>;
}

const RPC_CODE = /\b(cap_active|cap_daily|cap_first_week|scan_not_ready|listing_not_found|listing_not_renewable|already_reported|cannot_report_own)\b/;

const LISTING_COLS =
  'id, user_id, title, description, asking_price, currency, snap_category, snap_brand, snap_model, snap_condition, snap_p25, snap_median, snap_p75, ' +
  'snap_live_verified, fair_price_badge, city, location, photo_paths, status, moderation_status, expires_at, created_at, sold_price, cross_posted_platforms';

/** PostgREST returns geography as GeoJSON or EWKB hex depending on version; handle both. */
export function pointFrom(loc: unknown): { lat: number; lng: number } {
  if (loc && typeof loc === 'object' && 'coordinates' in loc) {
    const [lng, lat] = (loc as { coordinates: [number, number] }).coordinates;
    return { lat, lng };
  }
  if (typeof loc === 'string' && /^[0-9a-f]+$/i.test(loc) && loc.length >= 42) {
    // EWKB little-endian Point with SRID: 01 | 01000020 | srid(4) | x(8) | y(8)
    const bytes = new Uint8Array(loc.match(/../g)!.map((h) => parseInt(h, 16)));
    const view = new DataView(bytes.buffer);
    const le = bytes[0] === 1;
    const type = view.getUint32(1, le);
    const off = type & 0x20000000 ? 9 : 5;
    return { lng: view.getFloat64(off, le), lat: view.getFloat64(off + 8, le) };
  }
  return { lat: 0, lng: 0 };
}

function listingFrom(r: Record<string, unknown>): ListingRow {
  const { location, ...rest } = r;
  const p = pointFrom(location);
  return {
    ...(rest as unknown as ListingRow),
    asking_price: Number(r.asking_price),
    snap_p25: Number(r.snap_p25),
    snap_median: Number(r.snap_median),
    snap_p75: Number(r.snap_p75),
    sold_price: r.sold_price === null ? null : Number(r.sold_price),
    lat: p.lat,
    lng: p.lng,
  };
}

export class SupabaseMarketStore implements MarketStore {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) {
      const code = error.message.match(RPC_CODE)?.[1];
      if (code) throw new MarketRpcError(code);
      throw new Error(`${fn}: ${error.message}`);
    }
    return data as T;
  }

  publishGate(userId: string, deviceKey: string | null): Promise<PublishGate> {
    return this.rpc<PublishGate>('listing_publish_gate', { p_user: userId, p_device_key: deviceKey });
  }

  async getScan(scanId: string, userId: string): Promise<MarketScan | null> {
    const { data, error } = await this.db
      .from('scans')
      .select('id, status, currency, photo_paths, front_dhash, stage_a_json, valuation_json')
      .eq('id', scanId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(`get scan: ${error.message}`);
    if (!data) return null;
    return {
      id: data.id,
      status: data.status,
      currency: data.currency,
      photo_paths: data.photo_paths,
      front_dhash: data.front_dhash === null ? null : String(data.front_dhash),
      stage_a: data.stage_a_json,
      valuation: data.valuation_json,
    };
  }

  async liveListingForScan(scanId: string): Promise<string | null> {
    const { data, error } = await this.db.from('listings').select('id').eq('scan_id', scanId).in('status', ['active', 'draft']).limit(1).maybeSingle();
    if (error) throw new Error(`listing for scan: ${error.message}`);
    return data?.id ?? null;
  }

  async similarPhotos(dhashSigned: string) {
    return (await this.rpc<{ owner_id: string; listing_id: string | null; dist: number }[]>('similar_photos', { p_hash: dhashSigned, p_max: 6 })) ?? [];
  }

  async brokerScore(i: Parameters<MarketStore['brokerScore']>[0]): Promise<number> {
    return Number(
      await this.rpc<number>('broker_score', {
        p_user: i.userId,
        p_category: i.category,
        p_description: i.description,
        p_stock_photo: i.stockPhoto,
        p_contact_cues: i.contactCues,
        p_price_ratio: i.priceRatio,
      }),
    );
  }

  async createListing(i: CreateListingInput) {
    const rows = await this.rpc<{ fair_price_badge: 'great_deal' | 'fair' | 'none' }[]>('create_listing', {
      p_id: i.id,
      p_user: i.userId,
      p_scan: i.scanId,
      p_title: i.title,
      p_description: i.description,
      p_price: i.price,
      p_currency: i.currency,
      p_city: i.city,
      p_lat: i.lat,
      p_lng: i.lng,
      p_photo_paths: i.photoPaths,
      p_moderation: i.moderation,
      p_broker: i.brokerScore,
      p_max_active: i.caps.active,
      p_max_daily: i.caps.daily,
      p_max_first_week: i.caps.firstWeek,
    });
    return rows?.[0]?.fair_price_badge ?? 'none';
  }

  async addAbuseStrike(userId: string, deviceKey: string | null) {
    await this.rpc('add_abuse_strike', { p_user: userId, p_device_key: deviceKey });
  }

  renew(userId: string, listingId: string, maxActive: number) {
    return this.rpc<string>('renew_listing', { p_user: userId, p_listing: listingId, p_max_active: maxActive });
  }

  async report(i: Parameters<MarketStore['report']>[0]) {
    const rows = await this.rpc<{ weight: number; hidden: boolean }[]>('submit_listing_report', {
      p_listing: i.listingId,
      p_reporter: i.reporterId,
      p_device_key: i.deviceKey,
      p_category: i.category,
      p_ip_bucket: i.ipBucket,
      p_note: i.note,
    });
    return { weight: Number(rows[0]!.weight), hidden: rows[0]!.hidden };
  }

  async feed(i: Parameters<MarketStore['feed']>[0]): Promise<FeedRow[]> {
    const rows = await this.rpc<FeedRow[]>('market_feed', {
      p_viewer: i.viewer,
      p_lat: i.lat,
      p_lng: i.lng,
      p_radius_km: i.radiusKm,
      p_category: i.category,
      p_query: i.q,
      p_limit: i.limit,
      p_offset: i.offset,
    });
    return (rows ?? []).map((r) => ({ ...r, asking_price: Number(r.asking_price), distance_km: Number(r.distance_km) }));
  }

  async listing(id: string): Promise<ListingRow | null> {
    const { data, error } = await this.db.from('listings').select(LISTING_COLS).eq('id', id).maybeSingle();
    if (error) throw new Error(`listing: ${error.message}`);
    return data ? listingFrom(data as unknown as Record<string, unknown>) : null;
  }

  async myListings(userId: string): Promise<ListingRow[]> {
    const { data, error } = await this.db.from('listings').select(LISTING_COLS).eq('user_id', userId).neq('status', 'removed').order('created_at', { ascending: false }).limit(100);
    if (error) throw new Error(`my listings: ${error.message}`);
    return (data ?? []).map((r) => listingFrom(r as unknown as Record<string, unknown>));
  }

  async blockedBetween(a: string, b: string) {
    return (await this.rpc<boolean>('blocked_between', { p_a: a, p_b: b })) === true;
  }

  async pushTokens(userId: string): Promise<string[]> {
    const { data, error } = await this.db.from('push_tokens').select('token').eq('user_id', userId);
    if (error) throw new Error(`push tokens: ${error.message}`);
    return (data ?? []).map((r) => r.token as string);
  }

  async threadForNotify(messageId: number) {
    const rows = await this.rpc<Awaited<ReturnType<MarketStore['threadForNotify']>>[]>('thread_for_notify', { p_message: messageId });
    return rows?.[0] ?? null;
  }
}
