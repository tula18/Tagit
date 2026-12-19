/**
 * Operator endpoints (no app traffic):
 *  - POST /storage-gc      APP_ENV=staging only. Hourly pg_cron (set up by `pnpm staging:setup`) deletes
 *                          stg-temp-scans objects older than 24h: the staging stand-in for the R2 lifecycle rule.
 *                          Requires x-cron-secret = STAGING_CRON_SECRET.
 *  - GET  /service-status  Adapter names per slot (+ the staging LIVE/SKIPPED report) for verify:staging /
 *                          verify:live. Open in dev/staging; in beta/prod it needs x-verify-token =
 *                          VERIFY_LIVE_TOKEN and is a 404 when that secret is unset. Never returns secret values.
 */
import { timingSafeEqual } from './billing/signatures.ts';
import { corsHeaders, envFailure, errorBody, json } from './http.ts';
import type { ServerEnv } from './env.ts';
import type { AuthLookup } from './fn.ts';
import { isStagingTester } from './stagingTester.ts';
import { describeProviders, getProviders } from './providers/index.ts';
import { SupabaseStorageAdapter } from './providers/real/supabaseStorage.ts';
import { stagingReport } from './providers/staging.ts';
import type { ServerProviders } from './providers/types.ts';

export const TEMP_SCAN_TTL_MS = 24 * 60 * 60 * 1000;

type Resolve = () => { env: ServerEnv; providers: ServerProviders };

const secretMatches = (given: string | null, expected: string | undefined) =>
  !!given && !!expected && expected.trim() !== '' && timingSafeEqual(given, expected.trim());

export function createStorageGcHandler(resolve: Resolve = getProviders, now: () => number = Date.now) {
  return async (req: Request): Promise<Response> => {
    let ctx: ReturnType<Resolve>;
    try {
      ctx = resolve();
    } catch (e) {
      return envFailure(e);
    }
    const { env, providers } = ctx;
    if (env.appEnv !== 'staging') return json(errorBody('NOT_FOUND', 'not found'), 404, env.appEnv);
    if (req.method !== 'POST') return json(errorBody('METHOD_NOT_ALLOWED', 'use POST'), 405, env.appEnv);
    if (!secretMatches(req.headers.get('x-cron-secret'), env.get('STAGING_CRON_SECRET'))) {
      return json(errorBody('UNAUTHORIZED', 'bad cron secret'), 401, env.appEnv);
    }
    if (!(providers.storage instanceof SupabaseStorageAdapter)) {
      return json(errorBody('UNSUPPORTED', 'staging storage only'), 400, env.appEnv);
    }
    const removed = await providers.storage.deleteTempOlderThan(now() - TEMP_SCAN_TTL_MS);
    console.log('[STAGING] storage-gc', JSON.stringify({ removed }));
    return json({ ok: true, removed }, 200, env.appEnv);
  };
}

export function createServiceStatusHandler(resolve: Resolve = getProviders, auth: AuthLookup | null = null) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    let ctx: ReturnType<Resolve>;
    try {
      ctx = resolve();
    } catch (e) {
      return envFailure(e);
    }
    const { env, providers } = ctx;
    const store = env.appEnv === 'beta' || env.appEnv === 'prod';
    if (store && !secretMatches(req.headers.get('x-verify-token'), env.get('VERIFY_LIVE_TOKEN'))) {
      return json(errorBody('NOT_FOUND', 'not found'), 404, env.appEnv);
    }
    return json(
      {
        app_env: env.appEnv,
        vision: { provider: env.visionProvider, fallback: env.visionFallback },
        adapters: describeProviders(providers),
        services: env.appEnv === 'staging' ? stagingReport(env) : null,
        // Staging tools: is the caller on the staging tester pass? (always false outside staging)
        tester: env.appEnv === 'staging' && auth ? isStagingTester(env.appEnv, (k) => env.get(k), await auth(req).catch(() => null)) : false,
      },
      200,
      env.appEnv,
    );
  };
}
