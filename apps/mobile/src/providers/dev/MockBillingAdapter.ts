/**
 * Dev billing (APP_ENV=dev): no store, no RevenueCat account. A "purchase" asks the dev-tools function to
 * send a signed, simulated RevenueCat webhook to the local /revenuecat-webhook — so the exact server path
 * that production uses (signature → rc_apply_event → entitlements/balances) is what changes the plan.
 * Status is read back from the server (my_billing), never kept locally.
 */
import { callFunction } from '@/lib/api';
import { getSupabase } from '@/lib/supabase';

import type { BillingAdapter, BillingPlan, BillingProduct, BillingStatus } from '../types';

type Row = { pro_status: string; period_type: string | null; product_id: string | null; expires_at: string | null };

export function statusFromRow(r: Row | undefined): BillingStatus {
  if (!r || r.pro_status === 'none') return { plan: 'free', expiresAt: null };
  const plan: BillingPlan =
    r.pro_status === 'trial' || r.period_type === 'trial' ? 'trial' : r.product_id === 'tagit_pro_monthly' ? 'pro_monthly' : 'pro_annual';
  return { plan, expiresAt: r.expires_at };
}

export class MockBillingAdapter implements BillingAdapter {
  readonly name = 'MockBillingAdapter';
  readonly isMock = true;

  async configure(_appUserId: string): Promise<void> {
    // The Supabase session is the identity; nothing to configure locally.
  }

  async getStatus(): Promise<BillingStatus> {
    const { data, error } = await getSupabase().rpc('my_billing');
    if (error) throw new Error(error.message);
    return statusFromRow((data as Row[] | null)?.[0]);
  }

  async purchase(product: BillingProduct): Promise<BillingStatus> {
    if (product === 'scan_pack_5') await callFunction('dev-tools', { action: 'grant-pack' });
    // Annual starts with the 7-day free trial (locked pricing: annual = trial entry point).
    else await this.setPlan(product === 'pro_annual' ? 'trial' : product);
    return this.getStatus();
  }

  async restore(): Promise<BillingStatus> {
    return this.getStatus();
  }

  /** Dev Menu: switch plan through simulated webhooks (free = EXPIRATION). */
  async setPlan(plan: BillingPlan): Promise<void> {
    await callFunction('dev-tools', { action: 'billing-plan', plan });
  }
}
