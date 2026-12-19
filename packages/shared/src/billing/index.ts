/**
 * Monetization constants + API contracts shared by the app and Edge Functions (spec §8.1, Screen 6).
 * Prices and limits are LOCKED product decisions; change them only with the owner.
 */
import { z } from 'zod';

export const ENTITLEMENT_PRO = 'pro';

/** Store product ids (App Store Connect / Play Console / RevenueCat must use exactly these). */
export const PRODUCT_IDS = {
  pro_monthly: 'tagit_pro_monthly',
  pro_annual: 'tagit_pro_annual',
  scan_pack_5: 'tagit_scan_pack_5',
} as const;
export type ProductKey = keyof typeof PRODUCT_IDS;

/** Display prices (the store's localized price wins at runtime when available). */
export const PRICES = {
  IL: { pro_monthly: '₪34.90', pro_annual: '₪179.90', pro_annual_per_month: '₪14.99', scan_pack_5: '₪9.90' },
  US: { pro_monthly: '$9.99', pro_annual: '$59.99', pro_annual_per_month: '$5.00', scan_pack_5: '$2.99' },
} as const;

export type MarketRegion = 'IL' | 'US' | 'OTHER';
export const priceRegion = (r: MarketRegion): 'IL' | 'US' => (r === 'IL' ? 'IL' : 'US');

export const PACK_SCANS = 5;
export const AD_SCANS_PER_MONTH = 2;
export const REFERRAL_MONTHLY_CAP = 3;
export const REFERRAL_BONUS_SCANS = 2;
export const TRIAL_DAYS = 7;
export const TRIAL_SCAN_CAP = 30;

/** IL: 2 rewarded views = 1 lite scan; US / OTHER: 1 view = 1 lite scan. */
export const adViewsPerScan = (region: MarketRegion): 1 | 2 => (region === 'IL' ? 2 : 1);

/** Paywall "Watch Ad" counter: views toward the next scan, or capped once 2 ad-scans were earned. */
export function adProgress(region: MarketRegion, adViewsMonth: number, adScansMonth: number): { views: number; per: number; capped: boolean } {
  const per = adViewsPerScan(region);
  const capped = adScansMonth >= AD_SCANS_PER_MONTH;
  const views = capped ? per : Math.max(0, Math.min(per, adViewsMonth - adScansMonth * per));
  return { views, per, capped };
}

/** Invite link carried in the WhatsApp message (Universal Link / App Link → referral claim). */
export const REFERRAL_LINK_BASE = 'https://tagit.app/r/';
export const REFERRAL_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
export const referralLink = (code: string) => `${REFERRAL_LINK_BASE}${code}`;
/** Extracts a referral code from a tagit.app/r/<code> link or a bare code; null otherwise. */
export function parseReferralCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const m = input.trim().match(/(?:tagit\.app\/r\/|^)([A-Za-z0-9]{8})(?:[/?#].*)?$/);
  const code = m?.[1]?.toUpperCase() ?? null;
  return code && REFERRAL_CODE_RE.test(code) ? code : null;
}

// ── API contracts ───────────────────────────────────────────────────────────────────────────────
export const ReferralClaimRequestSchema = z.object({ code: z.string().transform((s) => s.trim().toUpperCase()).pipe(z.string().regex(REFERRAL_CODE_RE)) });
export const AccountDeleteRequestSchema = z.object({ confirm: z.literal('DELETE') });
export const ProDeviceReplaceRequestSchema = z.object({ old_device_id: z.string().regex(/^[0-9a-f]{12}$/) });

export type ReferralClaimStatus = 'pending' | 'rewarded' | 'rejected';
export interface ReferralClaimResponse {
  status: ReferralClaimStatus;
  reason: string | null;
}
export interface AdSessionResponse {
  ad_session: string;
  expires_at: string;
  user_id: string;
  views_per_scan: 1 | 2;
  ad_views_month: number;
  ad_scans_month: number;
}
export interface AccountDeleteResponse {
  deleted: true;
  storage_objects_removed: number;
  subscription_notice: string | null;
}
export interface ProDevice {
  device_id: string;
  platform: 'ios' | 'android' | null;
  first_seen: string;
  last_seen: string;
}
