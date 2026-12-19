/**
 * Client billing surface: the SERVER is the authority for plan + balances (RevenueCat webhook →
 * Postgres); the client reads them through `my_billing()` / `my_referral()` and drives store purchases
 * and rewarded ads through the Billing/Ad adapters (mock in dev, RevenueCat/AdMob in beta/prod).
 */
import { type ProDevice, referralLink } from '@tagit/shared/billing';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { callFunction } from '@/lib/api';
import { currentSession, ensureSession } from '@/lib/auth';
import { getSupabase } from '@/lib/supabase';
import { getProviders } from '@/providers';
import type { BillingProduct, RewardedAdOutcome } from '@/providers/types';

export interface BillingSnapshot {
  proStatus: 'none' | 'trial' | 'active' | 'grace' | 'billing_issue' | 'cancelled';
  isPro: boolean;
  productId: string | null;
  expiresAt: string | null;
  packBalance: number;
  referralLiteBalance: number;
  adLiteBalance: number;
  adViewsMonth: number;
  adScansMonth: number;
  region: 'IL' | 'US';
}

export interface ReferralSnapshot {
  code: string;
  link: string;
  rewardedThisMonth: number;
  cap: number;
}

export const FREE_SNAPSHOT: BillingSnapshot = {
  proStatus: 'none',
  isPro: false,
  productId: null,
  expiresAt: null,
  packBalance: 0,
  referralLiteBalance: 0,
  adLiteBalance: 0,
  adViewsMonth: 0,
  adScansMonth: 0,
  region: 'IL',
};

type BillingRow = {
  pro_status: BillingSnapshot['proStatus'];
  product_id: string | null;
  expires_at: string | null;
  pack_balance: number;
  referral_lite_balance: number;
  ad_lite_balance: number;
  ad_views_month: number;
  ad_scans_month: number;
  market_region: string;
};

export function snapshotFromRow(r: BillingRow | undefined | null): BillingSnapshot {
  if (!r) return FREE_SNAPSHOT;
  return {
    proStatus: r.pro_status,
    isPro: r.pro_status !== 'none',
    productId: r.product_id,
    expiresAt: r.expires_at,
    packBalance: r.pack_balance,
    referralLiteBalance: r.referral_lite_balance,
    adLiteBalance: r.ad_lite_balance,
    adViewsMonth: r.ad_views_month,
    adScansMonth: r.ad_scans_month,
    region: r.market_region === 'US' ? 'US' : 'IL',
  };
}

export async function fetchMyBilling(): Promise<BillingSnapshot> {
  await ensureSession();
  const { data, error } = await getSupabase().rpc('my_billing');
  if (error) throw new Error(error.message);
  return snapshotFromRow((data as BillingRow[] | null)?.[0]);
}

export async function fetchMyReferral(): Promise<ReferralSnapshot | null> {
  await ensureSession();
  const { data, error } = await getSupabase().rpc('my_referral');
  if (error) throw new Error(error.message);
  const r = (data as { referral_code: string; rewarded_this_month: number; monthly_cap: number }[] | null)?.[0];
  return r ? { code: r.referral_code, link: referralLink(r.referral_code), rewardedThisMonth: r.rewarded_this_month, cap: r.monthly_cap } : null;
}

export const BILLING_KEY = ['billing'] as const;
export const REFERRAL_KEY = ['referral'] as const;

export function useBilling() {
  return useQuery({ queryKey: BILLING_KEY, queryFn: fetchMyBilling, staleTime: 10_000 });
}

export function useReferral(enabled = true) {
  return useQuery({ queryKey: REFERRAL_KEY, queryFn: fetchMyReferral, enabled });
}

export function useRefreshBilling() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: BILLING_KEY }), qc.invalidateQueries({ queryKey: REFERRAL_KEY })]);
}

/** Purchases, ads and referrals need a real account (guests get one free scan only). */
export async function isGuest(): Promise<boolean> {
  const s = await currentSession();
  return !s || s.user.is_anonymous === true;
}

export async function purchase(product: BillingProduct): Promise<void> {
  const s = await ensureSession();
  const { billing } = getProviders();
  await billing.configure(s.user.id);
  await billing.purchase(product);
}

export async function restorePurchases(): Promise<void> {
  const s = await ensureSession();
  const { billing } = getProviders();
  await billing.configure(s.user.id);
  await billing.restore();
}

/** Server-issued one-time ad_session → rewarded ad (SSV binds the reward server-side). */
export async function watchRewardedAd(): Promise<RewardedAdOutcome> {
  const s = await ensureSession();
  const { ad_session } = await callFunction<{ ad_session: string }>('ad-session', {}, { attest: true });
  return getProviders().ads.showRewarded(ad_session, s.user.id);
}

export async function replaceProDevice(oldDeviceId: string): Promise<void> {
  await callFunction('pro-device', { old_device_id: oldDeviceId }, { attest: true });
}

export async function listProDevices(): Promise<ProDevice[]> {
  return (await callFunction<{ devices: ProDevice[] }>('pro-device', { action: 'list' }, { attest: true })).devices;
}

/** Store-side plan as the client sees it (sent as `client_pro`, for the webhook-lag fallback). Never throws. */
export async function clientProHint(): Promise<boolean> {
  try {
    if (await isGuest()) return false;
    return (await getProviders().billing.getStatus()).plan !== 'free';
  } catch {
    return false;
  }
}
