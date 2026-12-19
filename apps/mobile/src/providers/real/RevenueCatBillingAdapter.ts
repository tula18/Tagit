/**
 * RevenueCatBillingAdapter (beta/prod). The SDK is required lazily so dev bundles (MockBillingAdapter)
 * never touch the native module. The SERVER stays the authority for scans (webhook → Postgres); this
 * adapter only runs store purchases and reports the store-side plan (used as `client_pro` for the
 * REST v2 webhook-lag fallback). Exercised live only in Phase 6.
 */
import { ENTITLEMENT_PRO, PRODUCT_IDS } from '@tagit/shared/billing';
import type { CustomerInfo } from 'react-native-purchases';

import type { BillingAdapter, BillingProduct, BillingStatus } from '../types';

type PurchasesSdk = typeof import('react-native-purchases');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sdk = (): PurchasesSdk => require('react-native-purchases') as PurchasesSdk;

export class PurchaseCancelledError extends Error {
  constructor() {
    super('purchase cancelled');
    this.name = 'PurchaseCancelledError';
  }
}

export function statusFromCustomerInfo(info: Pick<CustomerInfo, 'entitlements'>): BillingStatus {
  const pro = info.entitlements.active[ENTITLEMENT_PRO];
  if (!pro) return { plan: 'free', expiresAt: null };
  const plan = pro.periodType === 'TRIAL' ? 'trial' : pro.productIdentifier === PRODUCT_IDS.pro_monthly ? 'pro_monthly' : 'pro_annual';
  return { plan, expiresAt: pro.expirationDate ?? null };
}

export class RevenueCatBillingAdapter implements BillingAdapter {
  readonly name = 'RevenueCatBillingAdapter';
  readonly isMock = false;
  private configured: string | null = null;

  constructor(private readonly apiKey: string) {}

  async configure(appUserId: string): Promise<void> {
    const Purchases = sdk().default;
    if (this.configured === appUserId) return;
    if (this.configured === null) Purchases.configure({ apiKey: this.apiKey, appUserID: appUserId });
    else await Purchases.logIn(appUserId); // app_user_id === Supabase uid (§8.2)
    this.configured = appUserId;
  }

  async getStatus(): Promise<BillingStatus> {
    return statusFromCustomerInfo(await sdk().default.getCustomerInfo());
  }

  async purchase(product: BillingProduct): Promise<BillingStatus> {
    const { default: Purchases, PRODUCT_CATEGORY } = sdk();
    const consumable = product === 'scan_pack_5';
    const [storeProduct] = await Purchases.getProducts([PRODUCT_IDS[product]], consumable ? PRODUCT_CATEGORY.NON_SUBSCRIPTION : PRODUCT_CATEGORY.SUBSCRIPTION);
    if (!storeProduct) throw new Error(`store product ${PRODUCT_IDS[product]} unavailable`);
    try {
      return statusFromCustomerInfo((await Purchases.purchaseStoreProduct(storeProduct)).customerInfo);
    } catch (e) {
      if ((e as { userCancelled?: boolean }).userCancelled) throw new PurchaseCancelledError();
      throw e;
    }
  }

  async restore(): Promise<BillingStatus> {
    return statusFromCustomerInfo(await sdk().default.restorePurchases());
  }
}
