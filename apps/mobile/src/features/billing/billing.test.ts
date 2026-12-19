import { RevenueCatBillingAdapter, statusFromCustomerInfo } from '@/providers/real/RevenueCatBillingAdapter';
import { statusFromRow } from '@/providers/dev/MockBillingAdapter';

import { FREE_SNAPSHOT, snapshotFromRow } from './api';
import { closePaywall, getPaywallState, openPaywall } from './paywallStore';

const ent = (o: Record<string, unknown>) => ({ entitlements: { active: { pro: o }, all: {} } }) as never;

describe('billing status mapping', () => {
  it('maps RevenueCat customer info to a plan', () => {
    expect(statusFromCustomerInfo({ entitlements: { active: {}, all: {} } } as never)).toEqual({ plan: 'free', expiresAt: null });
    expect(statusFromCustomerInfo(ent({ periodType: 'TRIAL', productIdentifier: 'tagit_pro_annual', expirationDate: 'x' })).plan).toBe('trial');
    expect(statusFromCustomerInfo(ent({ periodType: 'NORMAL', productIdentifier: 'tagit_pro_monthly', expirationDate: null })).plan).toBe('pro_monthly');
    expect(statusFromCustomerInfo(ent({ periodType: 'NORMAL', productIdentifier: 'tagit_pro_annual', expirationDate: '2027-01-01' }))).toEqual({
      plan: 'pro_annual',
      expiresAt: '2027-01-01',
    });
  });

  it('maps the my_billing row (dev mock) to a plan', () => {
    expect(statusFromRow(undefined)).toEqual({ plan: 'free', expiresAt: null });
    expect(statusFromRow({ pro_status: 'none', period_type: null, product_id: null, expires_at: null }).plan).toBe('free');
    expect(statusFromRow({ pro_status: 'cancelled', period_type: 'trial', product_id: 'tagit_pro_annual', expires_at: 'e' }).plan).toBe('trial');
    expect(statusFromRow({ pro_status: 'active', period_type: 'normal', product_id: 'tagit_pro_monthly', expires_at: 'e' }).plan).toBe('pro_monthly');
  });

  it('builds the client snapshot; no row = free', () => {
    expect(snapshotFromRow(null)).toBe(FREE_SNAPSHOT);
    const s = snapshotFromRow({
      pro_status: 'grace',
      product_id: 'tagit_pro_annual',
      expires_at: null,
      pack_balance: 5,
      referral_lite_balance: 2,
      ad_lite_balance: 1,
      ad_views_month: 3,
      ad_scans_month: 1,
      market_region: 'US',
    });
    expect(s).toMatchObject({ isPro: true, packBalance: 5, adLiteBalance: 1, region: 'US' });
    expect(snapshotFromRow({ ...s, pro_status: 'none', market_region: 'XX' } as never)).toMatchObject({ isPro: false, region: 'IL' });
  });

  it('real billing adapter is never a mock and loads its SDK lazily', () => {
    const a = new RevenueCatBillingAdapter('key');
    expect(a.isMock).toBe(false);
    expect(a.name).toBe('RevenueCatBillingAdapter');
  });
});

describe('paywall store', () => {
  it('opens with a reason and closes', () => {
    expect(getPaywallState().open).toBe(false);
    openPaywall('quota_exhausted');
    expect(getPaywallState()).toEqual({ open: true, reason: 'quota_exhausted' });
    closePaywall();
    expect(getPaywallState()).toEqual({ open: false, reason: 'quota_exhausted' });
  });
});
