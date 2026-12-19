/**
 * Real (beta/prod) adapters — never selected in dev. Native SDKs (RevenueCat, AdMob, Sentry, PostHog,
 * expo-notifications) are required lazily inside the adapters; live verification happens in Phase 6.
 */
import { Platform } from 'react-native';

import { putFileToSignedUrl } from '@/lib/upload';

import type { ClientEnv } from '../config';
import type { Providers } from '../types';
import { AdMobAdAdapter } from './AdMobAdAdapter';
import { createAppIntegrityAttestationAdapter } from './AppIntegrityAttestationAdapter';
import { ExpoPushAdapter } from './ExpoPushAdapter';
import { RevenueCatBillingAdapter } from './RevenueCatBillingAdapter';
import { SentryPostHogTelemetryAdapter } from './SentryPostHogTelemetryAdapter';
import { createSupabaseAuthAdapter } from './SupabaseAuthAdapter';


export function createRealProviders(env: ClientEnv): Providers {
  return {
    auth: createSupabaseAuthAdapter(),
    storage: {
      name: 'R2StorageAdapter',
      isMock: false,
      // R2 presigned PUT (aws4fetch, signed server-side with exact content-type + content-length).
      uploadToSignedUrl: putFileToSignedUrl,
      publicUrl: (key: string) => `${env.r2PublicUrl.replace(/\/$/, '')}/${key}`,
    },
    billing: new RevenueCatBillingAdapter(Platform.OS === 'ios' ? env.revenueCatIosKey : env.revenueCatAndroidKey),
    ads: new AdMobAdAdapter(Platform.OS === 'ios' ? env.admobIosRewardedUnitId : env.admobAndroidRewardedUnitId),
    attestation: createAppIntegrityAttestationAdapter(Platform.OS === 'ios' ? 'ios' : 'android', env.googleCloudProjectNumber),
    telemetry: new SentryPostHogTelemetryAdapter({ sentryDsn: env.sentryDsn, posthogKey: env.posthogKey, posthogHost: env.posthogHost, appEnv: env.appEnv }),
    push: new ExpoPushAdapter(),
  };
}
