/**
 * getProviders(): the single server factory (§3.4 rule 3) + hard safety guard (§3.4.2).
 * APP_ENV=dev → mocks; staging → live where connected + SKIPPED otherwise (providers/staging.ts);
 * beta/prod → real adapters only. A mock selected outside dev throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV;
 * a staging-only adapter (Skipped*, Supabase Storage) outside staging throws STAGING_ADAPTER_OUTSIDE_STAGING;
 * missing required secrets throw MISSING_REQUIRED_SECRETS.
 */
import { assertNoMockAdapters } from '@tagit/shared/env.ts';

import { type EnvLookup, type ServerEnv, denoEnv, loadServerEnv } from '../env.ts';
import { createDevServerProviders } from './dev/index.ts';
import { createRealServerProviders } from './real/index.ts';
import { isSkippedAdapter } from './skipped.ts';
import { createStagingServerProviders, formatStagingReport, stagingReport } from './staging.ts';
import type { ServerProviders } from './types.ts';
import { assertNoTesterPassOutsideStaging } from '../stagingTester.ts';

const STAGING_ONLY_ADAPTERS = ['SupabaseStorageAdapter'];

/** beta/prod: refuse any staging-only adapter (R2 and every store service stay mandatory). */
export function assertNoStagingAdapters(appEnv: string, providers: ServerProviders): void {
  if (appEnv === 'staging' || appEnv === 'dev') return;
  const bad = Object.entries(providers)
    .filter(([, a]) => isSkippedAdapter(a.name) || a.name.startsWith('Staging') || STAGING_ONLY_ADAPTERS.includes(a.name))
    .map(([slot, a]) => `${slot}=${a.name}`);
  if (bad.length) throw new Error(`STAGING_ADAPTER_OUTSIDE_STAGING: ${bad.join(', ')} with APP_ENV=${appEnv}`);
}

let stagingLogged = false;

export function createServerProviders(env: ServerEnv): ServerProviders {
  const providers =
    env.appEnv === 'dev'
      ? createDevServerProviders(env)
      : env.appEnv === 'staging'
        ? createStagingServerProviders(env)
        : createRealServerProviders(env);
  assertNoMockAdapters(env.appEnv, { ...providers });
  assertNoStagingAdapters(env.appEnv, providers);
  assertNoTesterPassOutsideStaging(env.appEnv, (k) => env.get(k));
  if (env.appEnv === 'staging' && !stagingLogged) {
    stagingLogged = true;
    console.log(formatStagingReport(stagingReport(env)));
  }
  return providers;
}

/** Adapter names per slot — reported by dev-tools now and by `pnpm verify:live` in Phase 6. */
export function describeProviders(p: ServerProviders): Record<string, { name: string; isMock: boolean }> {
  return Object.fromEntries(Object.entries(p).map(([slot, a]) => [slot, { name: a.name, isMock: a.isMock }]));
}

let cached: { env: ServerEnv; providers: ServerProviders } | null = null;

export function getProviders(get: EnvLookup = denoEnv): { env: ServerEnv; providers: ServerProviders } {
  if (!cached || get !== denoEnv) {
    const env = loadServerEnv(get);
    const result = { env, providers: createServerProviders(env) };
    if (get !== denoEnv) return result;
    cached = result;
  }
  return cached;
}
