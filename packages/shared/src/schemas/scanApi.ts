/**
 * Edge Function contracts for the scan flow (scan-identify → scan-valuate → scan-save).
 * Request bodies are Zod-validated server-side; response shapes are shared TS types for the app.
 */
import { z } from 'zod';

import type { Category, Currency, Region, TierKey, Valuation } from '../pricing/types.ts';
import type { ListingCopy } from '../templates/listingCopy.ts';
import type { QuestionSet } from '../templates/questions.ts';

export const PHOTO_SLOTS = ['front', 'detail', 'label'] as const;
export type PhotoSlot = (typeof PHOTO_SLOTS)[number];

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** EXIF provenance sidecar (src/lib/provenance.ts), extracted before WebP re-encode strips EXIF. */
export const ProvenanceSchema = z.strictObject({
  source: z.enum(['camera', 'gallery']),
  capture_token: z.string().max(128).nullable(),
  date_time_original: z.string().max(40).nullable(),
  has_make_model_focal: z.boolean(),
  seconds_since_capture: z.number().nullable(),
  matches_screen_resolution: z.boolean(),
});
export type ProvenanceSidecar = z.infer<typeof ProvenanceSchema>;

export const ScanIdentifyRequestSchema = z.strictObject({
  scan_id: uuid,
  /** Slots already uploaded to temp-scans/{uid}/{scan_id}/{slot}.webp — `front` is required. */
  slots: z.array(z.enum(PHOTO_SLOTS)).min(1).max(3).refine((s) => s.includes('front') && new Set(s).size === s.length, 'front required, no duplicates'),
  /** 9×8 dHash of Photo 1 as 16 hex chars (unsigned 64-bit). */
  dhash: z.string().regex(/^[0-9a-f]{16}$/i),
  provenance: ProvenanceSchema.nullable(),
  ocr_text: z.string().max(2000).nullable(),
  barcode_gtin: z.string().regex(/^\d{8,14}$/).nullable(),
  locale: z.enum(['he', 'en']),
  /** The store SDK says Pro: lets the server do one RevenueCat REST v2 lookup if the webhook lags (§8.2). */
  client_pro: z.boolean().optional(),
});
export type ScanIdentifyRequest = z.infer<typeof ScanIdentifyRequestSchema>;

export const ScanValuateRequestSchema = z.strictObject({
  scan_id: uuid,
  /** Chosen option id per question slot, in order. */
  answers: z.tuple([z.string().min(1).max(40), z.string().min(1).max(40), z.string().min(1).max(40)]),
  /** "Which model is it?" chip / manual name — re-runs comps for that identity without an extra charge. */
  confirm_label: z.string().min(2).max(120).nullable().optional(),
});
export type ScanValuateRequest = z.infer<typeof ScanValuateRequestSchema>;

export const ScanSaveRequestSchema = z.strictObject({ scan_id: uuid });
export type ScanSaveRequest = z.infer<typeof ScanSaveRequestSchema>;

export type QuotaSource = 'cached' | 'pro' | 'trial' | 'guest' | 'lifetime_free' | 'monthly_free' | 'referral' | 'ad' | 'pack'
  /** Staging tester pass only (never in beta/prod). */
  | 'tester';
export type ScanTier = 'full' | 'lite';

export type RejectReason = 'not_sellable' | 'unsafe' | 'junk';

export interface IdentifiedItem {
  brand: string | null;
  model: string | null;
  variant: string | null;
  title: { en: string; he: string };
  category: Category;
  idConfidence: number;
  alternates: { label: string; confidence: number }[];
  needsLabelPhoto: boolean;
  /** "Which model is it?" — top two alternates are within 0.2 of each other, or confidence < 0.85. */
  needsModelConfirmation: boolean;
}

export interface ScanIdentifyResponse {
  scanId: string;
  status: 'awaiting_answers' | 'rejected';
  /** A 30-day repeat of the same photo by this user: Stage A reused, no new quota. */
  cached: boolean;
  item: IdentifiedItem;
  questions: QuestionSet;
  rejectReason: RejectReason | null;
  flags: { stockPhoto: boolean; photosMismatch: boolean; labelMismatch: boolean };
  quota: { source: QuotaSource; tier: ScanTier };
}

export interface CompPreview {
  kind: 'tagit_sold' | 'sold' | 'active_used';
  title: string;
  price: number;
  currency: Currency;
  observedAt: string;
  url: string | null;
  source: string;
}

export interface ScanValuateResponse {
  scanId: string;
  /** Identity the price is for: differs from identify's when the user typed a name or Lens corrected it. */
  item?: IdentifiedItem;
  valuation: Valuation;
  region: Region;
  defaultTier: TierKey;
  adjustedFor: { en: string[]; he: string[] };
  listingCopy: ListingCopy;
  comps: CompPreview[];
  quota: { source: QuotaSource; tier: ScanTier; charged: boolean };
}

export interface ScanSaveResponse {
  scanId: string;
  photoKeys: string[];
}

export type ScanErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'NOT_FOUND'
  | 'SCAN_NOT_READY'
  | 'SCAN_REJECTED'
  | 'STAGE_A_FAILED'
  | 'INCOMPLETE_ANSWERS'
  | 'PHOTO_MISSING';
