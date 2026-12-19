/**
 * Dev-only mock adapters (APP_ENV=dev). Never bundled when APP_ENV !== 'dev':
 * metro.config.js swaps this whole folder for providers/devStub.js.
 */
import { Platform } from 'react-native';

import { putFileToSignedUrl } from '@/lib/upload';

import { type ClientEnv, rewriteLocalhostForAndroid } from '../config';
import type { Providers } from '../types';
import { ConsolePushAdapter } from './ConsolePushAdapter';
import { MockAdAdapter } from './MockAdAdapter';
import { ConsoleTelemetryAdapter } from './ConsoleTelemetryAdapter';
import { MockAttestationAdapter } from './MockAttestationAdapter';
import { MockAuthAdapter } from './MockAuthAdapter';
import { MockBillingAdapter } from './MockBillingAdapter';

export function createDevProviders(env: ClientEnv): Providers {
  return {
    auth: new MockAuthAdapter(),
    storage: {
      name: 'LocalStorageAdapter',
      isMock: true,
      // Local Supabase Storage signed upload URL (same raw PUT as R2; the server returns the exact headers).
      uploadToSignedUrl: (target, fileUri) =>
        putFileToSignedUrl({ ...target, url: rewriteLocalhostForAndroid(target.url, env.appEnv, Platform.OS, env.devAndroidHost) }, fileUri),
      publicUrl: (key: string) =>
        `${env.supabaseUrl}/storage/v1/object/public/dev-public-listings/${key.replace(/^public-listings\//, '')}`,
    },
    billing: new MockBillingAdapter(),
    ads: new MockAdAdapter(),
    attestation: new MockAttestationAdapter(),
    telemetry: new ConsoleTelemetryAdapter(),
    push: new ConsolePushAdapter(),
  };
}
