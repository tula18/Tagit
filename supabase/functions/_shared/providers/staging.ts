/**
 * APP_ENV=staging — Zero-Card Cloud Staging (Phase 6A).
 *
 * Every service whose keys are present runs LIVE through its real adapter. Every service that is not
 * connected yet (card / store services: R2, Apple, Play Integrity, RevenueCat, AdMob, paid sold comps) is
 * SKIPPED: a Skipped* adapter that refuses with a clear 503 SERVICE_SKIPPED or reports the honest
 * "unavailable" result. Nothing is mocked or faked. Media lives in Supabase CLOUD Storage (stg-* buckets);
 * Cloudflare R2 stays mandatory in beta/prod. Staging can never ship: the client refuses it in release
 * builds and the preview/production EAS profiles refuse it at config time.
 */
import type { ServerEnv } from '../env.ts';
import { AppIntegrityAttestationAdapter } from './real/appIntegrity.ts';
import { AdMobSsvAdapter } from './real/billing/admob.ts';
import { RevenueCatBillingAdapter } from './real/billing/revenuecat.ts';
import { createCompsAdapter, createPushAdapter, createVisionAdapter } from './real/index.ts';
import { SupabaseStorageAdapter } from './real/supabaseStorage.ts';
import { skippedAds, skippedAppleAuth, skippedAttestation, skippedBilling } from './skipped.ts';
import type { AttestationAdapter, ServerProviders } from './types.ts';

export interface ServiceReport {
  live: string[];
  skipped: string[];
}

const has = (env: ServerEnv, ...keys: string[]) => keys.every((k) => (env.get(k) ?? '').trim() !== '');

/** Which optional services have their keys (pure: shared by the factory, the startup log and verify:staging). */
export function stagingServices(env: ServerEnv) {
  return {
    serper: has(env, 'SERPER_API_KEY'),
    ebay: has(env, 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET'),
    scrapingdog: has(env, 'SCRAPINGDOG_API_KEY'),
    searchapi: has(env, 'SEARCHAPI_API_KEY'),
    soldComps: has(env, 'COMPSAPI_KEY') || has(env, 'TRAWL_API_KEY'),
    apple: has(env, 'APPLE_TEAM_ID', 'APPLE_BUNDLE_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY_P8'),
    playIntegrity: has(env, 'ANDROID_PACKAGE_NAME', 'GOOGLE_PLAY_INTEGRITY_SA_JSON'),
    revenuecat: has(env, 'REVENUECAT_WEBHOOK_SECRET', 'REVENUECAT_REST_V2_KEY', 'REVENUECAT_PROJECT_ID'),
    admob: has(env, 'ADMOB_PUBLISHER_ID'),
  };
}

export function stagingReport(env: ServerEnv): ServiceReport {
  const s = stagingServices(env);
  const live = ['supabase', 'supabase-storage', env.visionProvider];
  if (env.visionFallback !== 'none' && env.visionFallback !== env.visionProvider) live.push(`${env.visionFallback} (fallback)`);
  const skipped = ['r2 (using Supabase Storage)'];
  const add = (on: boolean, name: string, skippedName = name) => (on ? live : skipped).push(on ? name : skippedName);
  add(s.serper, 'serper');
  add(s.ebay, 'ebay');
  add(s.scrapingdog, 'scrapingdog');
  add(s.searchapi, 'searchapi');
  add(s.soldComps, 'comps-sold', 'comps-sold (active listings only)');
  add(s.apple, 'apple');
  add(s.playIntegrity, 'play-integrity');
  add(s.revenuecat, 'revenuecat');
  add(s.admob, 'admob');
  live.push('expo-push');
  return { live, skipped };
}

export const formatStagingReport = (r: ServiceReport) => `[STAGING] Live: ${r.live.join(', ')} | Skipped: ${r.skipped.join(', ') || '-'}`;

/** Routes iOS / Android to the real adapter only when that platform's keys are connected. */
function stagingAttestation(env: ServerEnv, apple: boolean, play: boolean): AttestationAdapter {
  if (!apple && !play) return skippedAttestation('apple + play-integrity');
  const real = new AppIntegrityAttestationAdapter({
    appleTeamId: env.get('APPLE_TEAM_ID') ?? '',
    appleBundleId: env.get('APPLE_BUNDLE_ID') ?? '',
    // Staging runs only in dev-client builds, which attest in the App Attest development environment.
    allowAppAttestDevelopment: true,
    appleKeyId: env.get('APPLE_KEY_ID') ?? '',
    applePrivateKeyP8: env.get('APPLE_PRIVATE_KEY_P8') ?? '',
    androidPackageName: env.get('ANDROID_PACKAGE_NAME') ?? '',
    playServiceAccountB64: env.get('GOOGLE_PLAY_INTEGRITY_SA_JSON') ?? '',
  });
  if (apple && play) return real;
  const ios = apple ? real : skippedAttestation('apple');
  const android = play ? real : skippedAttestation('play-integrity');
  const pick = (p: 'ios' | 'android') => (p === 'ios' ? ios : android);
  return {
    name: apple ? 'StagingAttestation(ios=live,android=skipped)' : 'StagingAttestation(ios=skipped,android=live)',
    isMock: false,
    verifyAttestation: (i) => pick(i.platform).verifyAttestation(i),
    verifyAssertion: (i) => pick(i.platform).verifyAssertion(i),
    queryDeviceFlags: (t) => ios.queryDeviceFlags(t),
    updateDeviceFlags: (t, f) => ios.updateDeviceFlags(t, f),
  };
}

export function createStagingServerProviders(env: ServerEnv): ServerProviders {
  if (env.visionProvider === 'mock') throw new Error('DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV: mock vision provider in staging');
  const s = stagingServices(env);
  const supabaseUrl = (env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  return {
    vision: createVisionAdapter(env, env.visionProvider),
    comps: createCompsAdapter(env),
    storage: new SupabaseStorageAdapter({ internalUrl: supabaseUrl, publicUrl: supabaseUrl, serviceRoleKey: env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '' }),
    attestation: stagingAttestation(env, s.apple, s.playIntegrity),
    billing: s.revenuecat
      ? new RevenueCatBillingAdapter({
          webhookSecret: env.get('REVENUECAT_WEBHOOK_SECRET') ?? '',
          restV2Key: env.get('REVENUECAT_REST_V2_KEY') ?? '',
          projectId: env.get('REVENUECAT_PROJECT_ID') ?? '',
          proEntitlementId: env.get('REVENUECAT_PRO_ENTITLEMENT_ID') ?? '',
        })
      : skippedBilling(),
    ads: s.admob ? new AdMobSsvAdapter() : skippedAds(),
    auth: skippedAppleAuth(),
    telemetry: {
      name: 'SentryTelemetryAdapter',
      isMock: false,
      // Server events are not shipped anywhere yet (client Sentry/PostHog are live when their keys are set).
      event: () => undefined,
      error: (e, context = {}) => console.warn('[STAGING] error', JSON.stringify({ message: String(e), context })),
    },
    push: createPushAdapter(env),
  };
}
