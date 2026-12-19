/**
 * APP_ENV=staging client providers (zero-card cloud staging, Phase 6A). Only ever bundled when
 * EXPO_PUBLIC_APP_ENV=staging (metro swaps this folder for a throwing stub in beta/prod bundles), and
 * staging itself is refused in release builds, so none of this can reach a store build.
 *
 * Connected services use their real adapters. Not-connected card/store services use Skipped* adapters
 * that refuse with StagingSkippedError (shown as a clear staging notice); nothing is faked.
 */
import { Platform } from 'react-native';

import { putFileToSignedUrl } from '@/lib/upload';

import type { ClientEnv } from '../config';
import { AdMobAdAdapter } from '../real/AdMobAdAdapter';
import { createAppIntegrityAttestationAdapter } from '../real/AppIntegrityAttestationAdapter';
import { ExpoPushAdapter } from '../real/ExpoPushAdapter';
import { RevenueCatBillingAdapter } from '../real/RevenueCatBillingAdapter';
import { SentryPostHogTelemetryAdapter } from '../real/SentryPostHogTelemetryAdapter';
import { createSupabaseAuthAdapter } from '../real/SupabaseAuthAdapter';
import type { AdAdapter, BillingAdapter, Providers } from '../types';
import { StagingSkippedError } from '../skippedError';

export function skippedBilling(): BillingAdapter {
  const refuse = () => Promise.reject(new StagingSkippedError('revenuecat'));
  return {
    name: 'SkippedBillingAdapter',
    isMock: false,
    configure: () => Promise.resolve(),
    // Honest status: no store is connected, so nobody can hold a store subscription here.
    getStatus: () => Promise.resolve({ plan: 'free', expiresAt: null }),
    purchase: refuse,
    restore: refuse,
  };
}

export function skippedAds(): AdAdapter {
  return {
    name: 'SkippedAdAdapter',
    isMock: false,
    preload: () => Promise.resolve(false),
    showRewarded: () => Promise.reject(new StagingSkippedError('admob')),
  };
}

export function createStagingProviders(env: ClientEnv): Providers {
  const rcKey = Platform.OS === 'ios' ? env.revenueCatIosKey : env.revenueCatAndroidKey;
  const adUnit = Platform.OS === 'ios' ? env.admobIosRewardedUnitId : env.admobAndroidRewardedUnitId;
  const base = env.supabaseUrl.replace(/\/$/, '');
  return {
    auth: createSupabaseAuthAdapter(),
    storage: {
      name: 'SupabaseStorageAdapter',
      isMock: false,
      // Supabase Cloud Storage signed upload (stg-* buckets): same raw PUT as R2; the server returns the exact headers.
      uploadToSignedUrl: putFileToSignedUrl,
      publicUrl: (key: string) => `${base}/storage/v1/object/public/stg-public-listings/${key.replace(/^public-listings\//, '')}`,
    },
    billing: rcKey ? new RevenueCatBillingAdapter(rcKey) : skippedBilling(),
    ads: adUnit ? new AdMobAdAdapter(adUnit) : skippedAds(),
    // Real native attestation; if the server side is not connected it reports the device as unverified.
    attestation: createAppIntegrityAttestationAdapter(Platform.OS === 'ios' ? 'ios' : 'android', env.googleCloudProjectNumber),
    telemetry: new SentryPostHogTelemetryAdapter({ sentryDsn: env.sentryDsn, posthogKey: env.posthogKey, posthogHost: env.posthogHost, appEnv: env.appEnv }),
    push: new ExpoPushAdapter(),
  };
}
