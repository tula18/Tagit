/**
 * Environment resolution + hard safety guard (spec §3.4, §3.4.2).
 *
 * Runtime-agnostic: callers pass raw values in (process.env / Deno.env / Expo inlined vars),
 * so this module never touches a global environment itself.
 */

/**
 * dev = local mocks · staging = zero-card cloud staging (dev-client / local only, never a store build) ·
 * beta / prod = strict store builds (every required secret, zero mocks, R2 mandatory).
 */
export const APP_ENVS = ['dev', 'staging', 'beta', 'prod'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/** Environments that may ship to TestFlight / Play / the App Store. */
export const STORE_APP_ENVS = ['beta', 'prod'] as const;
export const isStoreAppEnv = (e: AppEnv): boolean => e === 'beta' || e === 'prod';

/** EAS build profiles that produce store-distributable builds and the only APP_ENV each accepts. */
export const STORE_BUILD_PROFILES: Readonly<Record<string, AppEnv>> = { preview: 'beta', production: 'prod' };

export const VISION_PROVIDERS = ['mock', 'anthropic', 'gemini', 'openai'] as const;
export type VisionProviderName = (typeof VISION_PROVIDERS)[number];
export type FallbackVisionProvider = Exclude<VisionProviderName, 'mock'> | 'none';

export const DEV_MOCK_SCENARIOS = [
  'default',
  'low_confidence',
  'unbranded',
  'stock_photo',
  'prohibited_item',
  'stage_a_failure',
  'photos_mismatch',
  'label_mismatch',
  'ad_no_fill',
] as const;
export type DevMockScenario = (typeof DEV_MOCK_SCENARIOS)[number];

export const ENV_ERROR = {
  DEV_MOCKS_FORBIDDEN: 'DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV',
  INVALID_APP_ENV: 'INVALID_APP_ENV',
  INVALID_VALUE: 'INVALID_ENV_VALUE',
  MISMATCH: 'APP_ENV_MISMATCH',
  MISSING_SECRETS: 'MISSING_REQUIRED_SECRETS',
  STAGING_FORBIDDEN: 'STAGING_FORBIDDEN_IN_STORE_BUILD',
} as const;
export type EnvErrorCode = (typeof ENV_ERROR)[keyof typeof ENV_ERROR];

export class EnvSafetyError extends Error {
  readonly code: EnvErrorCode;
  readonly details: readonly string[];
  constructor(code: EnvErrorCode, message: string, details: readonly string[] = []) {
    super(`${code}: ${message}`);
    this.name = 'EnvSafetyError';
    this.code = code;
    this.details = details;
  }
}

const blank = (v: string | null | undefined): v is null | undefined | '' =>
  v === undefined || v === null || v.trim() === '';

function oneOf<T extends string>(raw: string, allowed: readonly T[]): T | undefined {
  const v = raw.trim().toLowerCase();
  return (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

/**
 * Server side: a missing APP_ENV is treated as `prod` (mocks rejected).
 * An unknown value always throws — a typo must never silently pick an environment.
 */
export function resolveServerAppEnv(raw: string | null | undefined): AppEnv {
  if (blank(raw)) return 'prod';
  const env = oneOf(raw, APP_ENVS);
  if (!env) throw new EnvSafetyError(ENV_ERROR.INVALID_APP_ENV, `APP_ENV="${raw}" is not one of ${APP_ENVS.join(' | ')}`);
  return env;
}

/**
 * Client side: a missing EXPO_PUBLIC_APP_ENV defaults to `dev` only in a debug (__DEV__) build;
 * release builds default to `prod` (no mocks). `staging` is refused in a release build, so a staging
 * bundle can only ever run in a dev client.
 */
export function resolveClientAppEnv(raw: string | null | undefined, isDebugBuild: boolean): AppEnv {
  if (blank(raw)) return isDebugBuild ? 'dev' : 'prod';
  const env = oneOf(raw, APP_ENVS);
  if (!env) {
    throw new EnvSafetyError(ENV_ERROR.INVALID_APP_ENV, `EXPO_PUBLIC_APP_ENV="${raw}" is not one of ${APP_ENVS.join(' | ')}`);
  }
  if (env === 'staging' && !isDebugBuild) {
    throw new EnvSafetyError(ENV_ERROR.STAGING_FORBIDDEN, 'EXPO_PUBLIC_APP_ENV=staging is only allowed in a dev-client (debug) build');
  }
  return env;
}

/** Throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV whenever a mock/dev-only facility is attempted outside dev. */
export function assertMockAllowed(appEnv: AppEnv, what: string): void {
  if (appEnv !== 'dev') {
    throw new EnvSafetyError(ENV_ERROR.DEV_MOCKS_FORBIDDEN, `${what} is a dev-only mock and is forbidden when APP_ENV=${appEnv}`);
  }
}

/**
 * Stage A provider selection (§3.4 rule 6, §7.5).
 * dev: blank → mock (non-mock is an explicit, logged opt-in). beta/prod: blank → error, mock → forbidden.
 */
export function resolveVisionProvider(appEnv: AppEnv, raw: string | null | undefined): VisionProviderName {
  if (blank(raw)) {
    if (appEnv === 'dev') return 'mock';
    throw new EnvSafetyError(ENV_ERROR.MISSING_SECRETS, `AI_VISION_PROVIDER must be set when APP_ENV=${appEnv}`, ['AI_VISION_PROVIDER']);
  }
  const p = oneOf(raw, VISION_PROVIDERS);
  if (!p) throw new EnvSafetyError(ENV_ERROR.INVALID_VALUE, `AI_VISION_PROVIDER="${raw}" is not one of ${VISION_PROVIDERS.join(' | ')}`);
  if (p === 'mock') assertMockAllowed(appEnv, 'AI_VISION_PROVIDER=mock');
  return p;
}

export function resolveFallbackProvider(appEnv: AppEnv, raw: string | null | undefined): FallbackVisionProvider {
  if (blank(raw)) return 'none';
  const v = raw.trim().toLowerCase();
  if (v === 'none') return 'none';
  if (v === 'mock') {
    assertMockAllowed(appEnv, 'AI_VISION_FALLBACK_PROVIDER=mock');
    return 'none';
  }
  const p = oneOf(v, ['anthropic', 'gemini', 'openai'] as const);
  if (!p) throw new EnvSafetyError(ENV_ERROR.INVALID_VALUE, `AI_VISION_FALLBACK_PROVIDER="${raw}" is invalid`);
  return p;
}

/**
 * Client ↔ server environment mismatch guard (§3.4.2 rule 2). Any mismatch throws: a dev client
 * against a beta server (or vice versa) would mix mocks with real services.
 */
export function assertEnvMatch(clientEnv: AppEnv, serverEnv: AppEnv): void {
  if (clientEnv !== serverEnv) {
    throw new EnvSafetyError(ENV_ERROR.MISMATCH, `client EXPO_PUBLIC_APP_ENV=${clientEnv} but server APP_ENV=${serverEnv}`);
  }
}

/** Header every Edge Function response carries so the client can run assertEnvMatch(). */
export const APP_ENV_HEADER = 'x-tagit-app-env';

/** Adapter descriptor shared by client & server factories. */
export interface AdapterInfo {
  readonly name: string;
  readonly isMock: boolean;
}

/** Throws if any selected adapter is a mock outside dev (§3.4.2 rule 1). */
export function assertNoMockAdapters(appEnv: AppEnv, adapters: Readonly<Record<string, AdapterInfo>>): void {
  if (appEnv === 'dev') return;
  const mocks = Object.entries(adapters)
    .filter(([, a]) => a.isMock)
    .map(([slot, a]) => `${slot}=${a.name}`);
  if (mocks.length) {
    throw new EnvSafetyError(ENV_ERROR.DEV_MOCKS_FORBIDDEN, `mock adapters selected with APP_ENV=${appEnv}: ${mocks.join(', ')}`, mocks);
  }
}

/**
 * EAS build guard: the store profiles (preview → beta, production → prod) refuse any other APP_ENV,
 * so neither dev nor staging can ever be built for TestFlight / Play / the App Store.
 * Mirrored inline in apps/mobile/app.config.ts (which runs before workspace packages resolve).
 */
export function assertBuildProfileEnv(profile: string | null | undefined, appEnv: AppEnv): void {
  const p = (profile ?? '').trim();
  const required = STORE_BUILD_PROFILES[p];
  if (required && appEnv !== required) {
    throw new EnvSafetyError(ENV_ERROR.STAGING_FORBIDDEN, `EAS profile "${p}" must build APP_ENV=${required}, got ${appEnv}`);
  }
}
