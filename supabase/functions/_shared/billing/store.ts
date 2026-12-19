/** Monetization persistence behind an interface (service-role Supabase in production, in-memory in tests). */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { ProDevice } from '@tagit/shared/billing/index.ts';

export type RcApplyResult = 'duplicate' | 'unknown_user' | 'stale' | 'pack_credited' | 'applied' | 'ignored';
export type AdRewardStatus = 'duplicate' | 'bad_session' | 'capped' | 'counted' | 'granted';

export interface RcEventInput {
  eventId: string;
  type: string;
  appUserId: string;
  entitlement: string | null;
  productId: string | null;
  periodType: string | null;
  store: string | null;
  expiresAt: string | null;
  eventTsMs: number;
  isPack: boolean;
}

export interface QuotaRow {
  month: string;
  ad_views_month: number;
  ad_scans_month: number;
  market_region: 'IL' | 'US' | 'OTHER';
}

export interface BillingStore {
  applyRcEvent(e: RcEventInput): Promise<RcApplyResult>;
  hasActivePro(userId: string): Promise<boolean>;
  quota(userId: string): Promise<QuotaRow | null>;
  issueAdSession(userId: string, deviceKey: string): Promise<{ ad_session: string; expires_at: string }>;
  applyAdReward(txId: string, userId: string, adSession: string, rewardedAt: string): Promise<{ status: AdRewardStatus; ad_views: number; ad_scans: number; views_per_scan: number }>;
  claimReferral(refereeId: string, code: string, deviceKey: string, ipBucket: string): Promise<{ status: 'pending' | 'rewarded' | 'rejected'; reason: string | null }>;
  proDeviceReplace(userId: string, newDeviceKey: string, oldDeviceId: string): Promise<'ok' | 'swap_limit' | 'not_found'>;
  proDevices(userId: string): Promise<ProDevice[]>;
  deleteListings(userId: string): Promise<string[]>;
  deleteAuthUser(userId: string): Promise<void>;
}

const one = <T>(data: unknown): T => (Array.isArray(data) ? data[0] : data) as T;

export class SupabaseBillingStore implements BillingStore {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw error;
    return data as T;
  }

  applyRcEvent(e: RcEventInput): Promise<RcApplyResult> {
    return this.rpc<RcApplyResult>('rc_apply_event', {
      p_event_id: e.eventId,
      p_type: e.type,
      p_app_user_id: e.appUserId,
      p_entitlement: e.entitlement,
      p_product_id: e.productId,
      p_period_type: e.periodType,
      p_store: e.store,
      p_expires_at: e.expiresAt,
      p_event_ts_ms: e.eventTsMs,
      p_is_pack: e.isPack,
    });
  }

  async hasActivePro(userId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('revenuecat_entitlements')
      .select('status, expires_at')
      .eq('user_id', userId)
      .eq('entitlement', 'pro')
      .maybeSingle();
    if (error) throw error;
    if (!data) return false;
    const live = !data.expires_at || Date.parse(data.expires_at as string) > Date.now();
    return live && ['trial', 'active', 'grace', 'billing_issue', 'cancelled'].includes(data.status as string);
  }

  async quota(userId: string): Promise<QuotaRow | null> {
    const { data, error } = await this.db.from('scan_quotas').select('month, ad_views_month, ad_scans_month, market_region').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return (data as QuotaRow | null) ?? null;
  }

  async issueAdSession(userId: string, deviceKey: string) {
    return one<{ ad_session: string; expires_at: string }>(await this.rpc('ad_session_issue', { p_user: userId, p_device_key: deviceKey }));
  }

  async applyAdReward(txId: string, userId: string, adSession: string, rewardedAt: string) {
    return one<{ status: AdRewardStatus; ad_views: number; ad_scans: number; views_per_scan: number }>(
      await this.rpc('ad_reward_apply', { p_transaction_id: txId, p_user: userId, p_ad_session: adSession, p_rewarded_at: rewardedAt }),
    );
  }

  async claimReferral(refereeId: string, code: string, deviceKey: string, ipBucket: string) {
    return one<{ status: 'pending' | 'rewarded' | 'rejected'; reason: string | null }>(
      await this.rpc('referral_claim', { p_referee: refereeId, p_code: code, p_device_key: deviceKey, p_ip_bucket: ipBucket }),
    );
  }

  proDeviceReplace(userId: string, newDeviceKey: string, oldDeviceId: string) {
    return this.rpc<'ok' | 'swap_limit' | 'not_found'>('pro_device_replace', { p_user: userId, p_new_device_key: newDeviceKey, p_old_device_id: oldDeviceId });
  }

  async proDevices(userId: string): Promise<ProDevice[]> {
    const { data, error } = await this.db
      .from('pro_devices')
      .select('device_key, first_seen, last_seen')
      .eq('user_id', userId)
      .is('revoked_at', null)
      .order('last_seen', { ascending: false });
    if (error) throw error;
    const rows = data ?? [];
    const keys = rows.map((r) => r.device_key as string);
    const platforms = new Map<string, string>();
    if (keys.length) {
      const q = await this.db.from('device_quotas').select('device_key, platform').in('device_key', keys);
      if (q.error) throw q.error;
      for (const d of q.data ?? []) platforms.set(d.device_key as string, d.platform as string);
    }
    return rows.map((r) => ({
      device_id: String(r.device_key).slice(0, 12),
      platform: (platforms.get(r.device_key as string) ?? null) as ProDevice['platform'],
      first_seen: r.first_seen as string,
      last_seen: r.last_seen as string,
    }));
  }

  async deleteListings(userId: string): Promise<string[]> {
    const rows = await this.rpc<{ listing_id: string }[]>('account_delete_listings', { p_user: userId });
    return (rows ?? []).map((r) => r.listing_id);
  }

  async deleteAuthUser(userId: string): Promise<void> {
    const { error } = await this.db.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
}
