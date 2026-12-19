/**
 * getProviders(): the single client factory (§3.4 rule 3) + hard safety guard (§3.4.2).
 * Selection is configuration-only: EXPO_PUBLIC_APP_ENV=dev → mocks, staging → live where connected +
 * Skipped* otherwise (dev-client only), beta/prod → real adapters.
 */
import { type AppEnv, assertMockAllowed, assertNoMockAdapters } from '@tagit/shared/env';
import { assertSecretsPresent } from '@tagit/shared/env/requiredSecrets';

import { type ClientEnv, getClientEnv, rawClientEnv } from './config';
import { createDevProviders } from './dev';
import { createRealProviders } from './real';
import { createStagingProviders } from './staging';
import type { Providers } from './types';

export type { Providers } from './types';

/**
 * Boot-time validation. dev: nothing required. beta/prod: every missing client secret is listed,
 * and any mock adapter selection throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV.
 */
export function assertEnvSafety(env: ClientEnv, providers: Providers, raw = rawClientEnv): void {
  assertSecretsPresent('client', env.appEnv, (k) => raw[k]);
  assertNoMockAdapters(env.appEnv, { ...providers });
}

export function createProviders(env: ClientEnv): Providers {
  const providers =
    env.appEnv === 'dev' ? createDevProviders(env) : env.appEnv === 'staging' ? createStagingProviders(env) : createRealProviders(env);
  assertNoMockAdapters(env.appEnv, { ...providers });
  if (env.appEnv === 'beta' || env.appEnv === 'prod') {
    const staged = Object.entries(providers).filter(([, a]) => a.name.startsWith('Skipped') || a.name === 'SupabaseStorageAdapter');
    if (staged.length) throw new Error(`STAGING_ADAPTER_OUTSIDE_STAGING: ${staged.map(([k, a]) => `${k}=${a.name}`).join(', ')}`);
  }
  return providers;
}

/** Dev Menu & other dev-only surfaces call this before rendering anything. */
export function assertDevOnly(appEnv: AppEnv, what: string): void {
  assertMockAllowed(appEnv, what);
}

let cached: Providers | null = null;

export function getProviders(): Providers {
  if (!cached) {
    const env = getClientEnv();
    const providers = createProviders(env);
    assertEnvSafety(env, providers);
    cached = providers;
  }
  return cached;
}
