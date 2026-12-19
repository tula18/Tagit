/**
 * Edge Function contracts for Tagit Market (listing-publish / -renew / -report, market-feed).
 */
import { z } from 'zod';

import type { Category, Currency } from '../pricing/types.ts';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

export const ListingPublishRequestSchema = z.strictObject({
  scan_id: uuid,
  title: z.string().trim().min(3).max(80),
  description: z.string().trim().max(1500),
  asking_price: z.number().positive().max(1_000_000),
  /** Raw device location (or a picked city's centroid); snapped to a 500 m grid server-side. */
  lat,
  lng,
  city: z.string().trim().min(2).max(40),
});
export type ListingPublishRequest = z.infer<typeof ListingPublishRequestSchema>;

export const ListingRenewRequestSchema = z.strictObject({ listing_id: uuid });

export const REPORT_CATEGORIES = ['scam', 'prohibited', 'counterfeit', 'offensive', 'wrong_price', 'spam', 'other'] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export const ListingReportRequestSchema = z.strictObject({
  listing_id: uuid,
  category: z.enum(REPORT_CATEGORIES),
  note: z.string().trim().max(500).optional(),
});

export const MarketFeedQuerySchema = z.strictObject({
  lat,
  lng,
  radius_km: z.union([z.literal(5), z.literal(10), z.literal(25)]),
  /** One category or a comma list (filter chips like Tech = phones,computers,audio). */
  category: z.string().regex(/^[a-z_]+(,[a-z_]+){0,5}$/).max(80).optional(),
  q: z.string().trim().max(60).optional(),
  offset: z.number().int().min(0).max(500).default(0),
});
export type MarketFeedQuery = z.infer<typeof MarketFeedQuerySchema>;

export type ModerationOutcome = 'approved' | 'pending' | 'rejected';
export type PriceBadge = 'great_deal' | 'fair' | 'none';

export interface FeedListing {
  id: string;
  title: string;
  askingPrice: number;
  currency: Currency;
  category: Category;
  city: string;
  distanceKm: number;
  badge: PriceBadge;
  liveVerified: boolean;
  photoUrl: string;
  createdAt: string;
  /** Israel-wide fallback row (rendered under the "More across Israel" divider). */
  fallback: boolean;
  mine: boolean;
}

export interface MarketFeedResponse {
  listings: FeedListing[];
  nextOffset: number | null;
}

export interface ListingDetail extends FeedListing {
  description: string;
  photoUrls: string[];
  sellerId: string;
  snap: { p25: number; median: number; p75: number; brand: string | null; model: string | null; condition: string };
  status: 'draft' | 'active' | 'sold' | 'expired' | 'removed';
  highClone: boolean;
}

export interface ListingPublishResponse {
  listingId: string;
  moderation: ModerationOutcome;
  badge: PriceBadge;
  city: string;
}

export interface MyListing extends ListingDetail {
  moderation: 'pending' | 'approved' | 'rejected' | 'hidden_auto';
  expiresAt: string;
  soldPrice: number | null;
  crossPosted: string[];
}
