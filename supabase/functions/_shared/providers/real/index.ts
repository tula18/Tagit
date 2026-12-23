/**
 * Real (beta/prod) server adapters. Completed per phase (storage/attestation → 2, vision/comps → 3,
 * billing/ads/auth/push → 5) and unit-tested against recorded fixtures; exercised live only in Phase 6.
 */
import type { ServerEnv } from '../../env.ts';
import type { VisionProviderName } from '@tagit/shared/env.ts';

import { type CompsProviderAdapter, NotYetImplementedError, type ServerProviders, type VisionProviderAdapter } from '../types.ts';
import { AppIntegrityAttestationAdapter } from './appIntegrity.ts';
import { R2StorageAdapter } from './r2Storage.ts';
import { AnthropicVisionAdapter } from './vision/anthropic.ts';
import { DEFAULT_MODELS, type RealVisionConfig } from './vision/common.ts';
import { GeminiVisionAdapter } from './vision/gemini.ts';
import { OpenAIVisionAdapter } from './vision/openai.ts';
import { CheckedCompsAdapter } from './comps/checkedComps.ts';
import { createListingSorter } from './comps/listingSorter.ts';
import { VendorCompsAdapter } from './comps/vendorComps.ts';
import { AdMobSsvAdapter } from './billing/admob.ts';
import { RevenueCatBillingAdapter } from './billing/revenuecat.ts';
import { ExpoPushAdapter } from './expoPush.ts';

const pending = (adapter: string, method: string, phase: number) => () =>
  Promise.reject(new NotYetImplementedError(adapter, method, phase));

const VISION_KEY = { anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY' } as const;

/** Builds one real vision adapter; `asFallback` uses the provider's own default models. */
export function createVisionAdapter(env: ServerEnv, provider: Exclude<VisionProviderName, 'mock'>, asFallback = false): VisionProviderAdapter {
  const d = DEFAULT_MODELS[provider];
  const pick = (k: string, def: string) => (asFallback ? def : (env.get(k) ?? '').trim() || def);
  const cfg: RealVisionConfig = {
    apiKey: env.get(VISION_KEY[provider]) ?? '',
    fastModel: asFallback ? (env.get('AI_VISION_FALLBACK_MODEL') ?? '').trim() || d.fast : pick('AI_VISION_FAST_MODEL', d.fast),
    escalationModel: pick('AI_VISION_ESCALATION_MODEL', d.escalation),
  };
  if (provider === 'anthropic') return new AnthropicVisionAdapter(cfg);
  if (provider === 'gemini') return new GeminiVisionAdapter(cfg);
  return new OpenAIVisionAdapter(cfg);
}

function realVision(env: ServerEnv): VisionProviderAdapter {
  const provider = env.visionProvider;
  if (provider === 'mock') {
    // Unreachable outside dev: resolveVisionProvider() already threw DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV.
    throw new Error('DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV: mock vision provider in real factory');
  }
  return createVisionAdapter(env, provider);
}

/** AI_VISION_FALLBACK_PROVIDER adapter (null when 'none' or the same as the primary). */
export function createFallbackVision(env: ServerEnv): VisionProviderAdapter | null {
  const f = env.visionFallback;
  if (f === 'none' || f === env.visionProvider) return null;
  return createVisionAdapter(env, f, true);
}

/** Price-evidence vendors; any vendor without a key is skipped per query (CompsAPI / Trawl are optional everywhere). */
export function createCompsAdapter(env: ServerEnv): CompsProviderAdapter {
  const vendors = new VendorCompsAdapter({
    scrapingdogKey: env.get('SCRAPINGDOG_API_KEY') ?? '',
    searchapiKey: env.get('SEARCHAPI_API_KEY') ?? '',
    serperKey: env.get('SERPER_API_KEY') ?? '',
    ebayClientId: env.get('EBAY_CLIENT_ID') ?? '',
    ebayClientSecret: env.get('EBAY_CLIENT_SECRET') ?? '',
    compsapiKey: env.get('COMPSAPI_KEY') ?? '',
    trawlKey: env.get('TRAWL_API_KEY') ?? '',
  });
  return new CheckedCompsAdapter(vendors, createListingSorter(env));
}

export function createPushAdapter(env: ServerEnv): ExpoPushAdapter {
  return new ExpoPushAdapter({ accessToken: (env.get('EXPO_ACCESS_TOKEN') ?? '').trim() || undefined });
}

export function createRealServerProviders(env: ServerEnv): ServerProviders {
  // loadServerEnv() already asserted every beta/prod secret is present; ?? '' only satisfies the type.
  const need = (k: string) => env.get(k) ?? '';
  const publicBase = (env.get('R2_PUBLIC_BASE_URL') ?? '').replace(/\/$/, '');
  return {
    vision: realVision(env),
    comps: createCompsAdapter(env),
    storage: new R2StorageAdapter({
      accountId: need('R2_ACCOUNT_ID'),
      accessKeyId: need('R2_ACCESS_KEY_ID'),
      secretAccessKey: need('R2_SECRET_ACCESS_KEY'),
      bucket: need('R2_BUCKET_NAME'),
      publicBaseUrl: publicBase,
    }),
    attestation: new AppIntegrityAttestationAdapter({
      appleTeamId: need('APPLE_TEAM_ID'),
      appleBundleId: need('APPLE_BUNDLE_ID'),
      // TestFlight + App Store builds attest in the production App Attest environment.
      allowAppAttestDevelopment: false,
      appleKeyId: need('APPLE_KEY_ID'),
      applePrivateKeyP8: need('APPLE_PRIVATE_KEY_P8'),
      androidPackageName: need('ANDROID_PACKAGE_NAME'),
      playServiceAccountB64: need('GOOGLE_PLAY_INTEGRITY_SA_JSON'),
    }),
    billing: new RevenueCatBillingAdapter({
      webhookSecret: need('REVENUECAT_WEBHOOK_SECRET'),
      restV2Key: need('REVENUECAT_REST_V2_KEY'),
      projectId: need('REVENUECAT_PROJECT_ID'),
      proEntitlementId: env.get('REVENUECAT_PRO_ENTITLEMENT_ID') ?? '',
    }),
    ads: new AdMobSsvAdapter(),
    auth: { name: 'AppleAuthAdapter', isMock: false, revokeAppleToken: pending('AppleAuthAdapter', 'revokeAppleToken', 5) },
    telemetry: {
      name: 'SentryTelemetryAdapter',
      isMock: false,
      // Never let telemetry break a request: no-ops until wired in Phase 5.
      event: () => undefined,
      error: () => undefined,
    },
    push: createPushAdapter(env),
  };
}
