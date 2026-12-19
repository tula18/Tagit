/**
 * Startup validation (§3.4 rule 5): in `dev` nothing here is required; in `beta`/`prod` boot fails
 * fast listing every missing real secret. `staging` requires only the core (Supabase, pepper, AI key):
 * every other service is optional there and reported LIVE or SKIPPED at startup, never mocked.
 * Only the selected AI_VISION_PROVIDER (+ fallback) key is required.
 * Paid sold comps (COMPSAPI_KEY / TRAWL_API_KEY) are optional in every environment: without them,
 * comps come from eBay active listings + Serper + Lens and results are labelled "Active listings".
 */
import {
  type AppEnv,
  ENV_ERROR,
  EnvSafetyError,
  resolveFallbackProvider,
  resolveVisionProvider,
} from '../env.ts';

/** A requirement is a single key, or a list of alternatives where any one suffices. */
export type Requirement = string | readonly string[];

export const SERVER_REQUIRED: readonly Requirement[] = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DEVICE_KEY_PEPPER',
  // Auth & integrity
  'APPLE_TEAM_ID',
  'APPLE_BUNDLE_ID',
  'APPLE_KEY_ID',
  'APPLE_PRIVATE_KEY_P8',
  'APPLE_CLIENT_ID',
  'GOOGLE_OAUTH_WEB_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'ANDROID_PACKAGE_NAME',
  'GOOGLE_PLAY_INTEGRITY_SA_JSON',
  // Search & comps (primary or fallback vendor)
  ['SCRAPINGDOG_API_KEY', 'SEARCHAPI_API_KEY'],
  'SERPER_API_KEY',
  'EBAY_CLIENT_ID',
  'EBAY_CLIENT_SECRET',
  // Media
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_BASE_URL',
  // Monetization
  'REVENUECAT_WEBHOOK_SECRET',
  'REVENUECAT_REST_V2_KEY',
  'REVENUECAT_PROJECT_ID',
];

/** APP_ENV=staging: the zero-card core. Everything else is optional (LIVE when set, SKIPPED when not). */
export const STAGING_SERVER_REQUIRED: readonly Requirement[] = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DEVICE_KEY_PEPPER'];
export const STAGING_CLIENT_REQUIRED: readonly Requirement[] = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'];

export const CLIENT_REQUIRED: readonly Requirement[] = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_R2_PUBLIC_URL',
  'EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER',
  'EXPO_PUBLIC_REVENUECAT_IOS_KEY',
  'EXPO_PUBLIC_REVENUECAT_ANDROID_KEY',
  'EXPO_PUBLIC_ADMOB_IOS_APP_ID',
  'EXPO_PUBLIC_ADMOB_ANDROID_APP_ID',
  'EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID',
  'EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID',
  'EXPO_PUBLIC_SENTRY_DSN',
  'EXPO_PUBLIC_POSTHOG_KEY',
  'EXPO_PUBLIC_POSTHOG_HOST',
];

const VISION_KEY: Record<'anthropic' | 'gemini' | 'openai', string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
};

export type EnvLookup = (key: string) => string | undefined;

function missingOf(reqs: readonly Requirement[], get: EnvLookup): string[] {
  const has = (k: string) => (get(k) ?? '').trim() !== '';
  return reqs
    .filter((r) => (typeof r === 'string' ? !has(r) : !r.some(has)))
    .map((r) => (typeof r === 'string' ? r : r.join(' | ')));
}

/** Returns the list of missing server secrets (empty in dev). */
export function missingServerSecrets(appEnv: AppEnv, get: EnvLookup): string[] {
  if (appEnv === 'dev') return [];
  const reqs: Requirement[] = [...(appEnv === 'staging' ? STAGING_SERVER_REQUIRED : SERVER_REQUIRED)];
  const provider = resolveVisionProvider(appEnv, get('AI_VISION_PROVIDER'));
  if (provider !== 'mock') reqs.push(VISION_KEY[provider]);
  const fallback = resolveFallbackProvider(appEnv, get('AI_VISION_FALLBACK_PROVIDER'));
  if (fallback !== 'none') reqs.push(VISION_KEY[fallback]);
  return missingOf(reqs, get);
}

export function missingClientSecrets(appEnv: AppEnv, get: EnvLookup): string[] {
  if (appEnv === 'dev') return [];
  return missingOf(appEnv === 'staging' ? STAGING_CLIENT_REQUIRED : CLIENT_REQUIRED, get);
}

export function assertSecretsPresent(side: 'client' | 'server', appEnv: AppEnv, get: EnvLookup): void {
  const missing = side === 'server' ? missingServerSecrets(appEnv, get) : missingClientSecrets(appEnv, get);
  if (missing.length) {
    throw new EnvSafetyError(
      ENV_ERROR.MISSING_SECRETS,
      `APP_ENV=${appEnv} is missing ${missing.length} required ${side} secret(s): ${missing.join(', ')}`,
      missing,
    );
  }
}
