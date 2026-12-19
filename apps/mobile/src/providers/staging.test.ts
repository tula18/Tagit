/** APP_ENV=staging (Phase 6A, zero-card): live where connected, Skipped* otherwise, never in a store build. */
import path from 'node:path';

import { ENV_ERROR, EnvSafetyError } from '@tagit/shared/env';

import { buildClientEnv } from './config';
import { assertEnvSafety, createProviders } from './index';
import { isSkippedAdapter, isStagingSkipped, StagingSkippedError } from './skippedError';

const stagingRaw = {
  EXPO_PUBLIC_APP_ENV: 'staging',
  EXPO_PUBLIC_SUPABASE_URL: 'https://ref.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon',
};

describe('APP_ENV=staging client', () => {
  it('runs only in a dev-client (debug) build', () => {
    expect(buildClientEnv(stagingRaw, true, 'android').appEnv).toBe('staging');
    expect(() => buildClientEnv(stagingRaw, false, 'android')).toThrow(
      expect.objectContaining({ code: ENV_ERROR.STAGING_FORBIDDEN }),
    );
  });

  it('needs only the Supabase URL + anon key, and uses zero mock adapters', () => {
    const env = buildClientEnv(stagingRaw, true, 'android');
    const p = createProviders(env);
    expect(() => assertEnvSafety(env, p, stagingRaw)).not.toThrow();
    expect(Object.values(p).some((a) => a.isMock)).toBe(false);
    expect(p.storage.name).toBe('SupabaseStorageAdapter');
    expect(p.storage.publicUrl('public-listings/l1/0.webp')).toBe('https://ref.supabase.co/storage/v1/object/public/stg-public-listings/l1/0.webp');
    expect(p.billing.name).toBe('SkippedBillingAdapter');
    expect(p.ads.name).toBe('SkippedAdAdapter');
    expect(isSkippedAdapter(p.billing)).toBe(true);
  });

  it('missing core keys fail fast', () => {
    const raw = { EXPO_PUBLIC_APP_ENV: 'staging' };
    const env = buildClientEnv(raw, true, 'ios');
    expect(() => assertEnvSafety(env, createProviders(env), raw)).toThrow(EnvSafetyError);
  });

  it('skipped services refuse with a staging notice — never a fake purchase or reward', async () => {
    const p = createProviders(buildClientEnv(stagingRaw, true, 'ios'));
    await expect(p.billing.purchase('pro_monthly')).rejects.toBeInstanceOf(StagingSkippedError);
    await expect(p.billing.restore()).rejects.toBeInstanceOf(StagingSkippedError);
    await expect(p.billing.getStatus()).resolves.toEqual({ plan: 'free', expiresAt: null });
    await expect(p.ads.preload()).resolves.toBe(false);
    const err = await p.ads.showRewarded('s', 'u').catch((e: unknown) => e);
    expect(isStagingSkipped(err)).toBe(true);
  });

  it('a connected key switches the service live with no code change', () => {
    const p = createProviders(buildClientEnv({ ...stagingRaw, EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'appl_x', EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID: 'ca-app-pub-1/2' }, true, 'ios'));
    expect(p.billing.name).toBe('RevenueCatBillingAdapter');
    expect(p.ads.name).toBe('AdMobAdAdapter');
  });
});

describe('store builds can never be staging', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const metro = require('../../metro.config.js') as {
    isStagingOnlyPath: (p: string) => boolean;
    withDevExclusion: (cfg: unknown, appEnv: string) => { resolver: { resolveRequest: (ctx: unknown, m: string, p: string) => { type: string; filePath: string } } };
  };
  const stagingFile = path.join(__dirname, 'staging', 'index.ts');
  const resolveWith = (appEnv: string) =>
    metro.withDevExclusion({ resolver: { resolveRequest: () => ({ type: 'sourceFile', filePath: stagingFile }) } }, appEnv).resolver.resolveRequest({}, './staging', 'ios').filePath;

  it('metro swaps the staging adapters for a throwing stub in beta and prod bundles', () => {
    expect(metro.isStagingOnlyPath(stagingFile)).toBe(true);
    expect(resolveWith('beta')).toMatch(/stagingStub\.js$/);
    expect(resolveWith('prod')).toMatch(/stagingStub\.js$/);
    expect(resolveWith('staging')).toBe(stagingFile);
    // Staging tools sheet (src/staging/**) is staging-only too.
    expect(metro.isStagingOnlyPath(path.join(__dirname, '..', 'staging', 'StagingTools.tsx'))).toBe(true);
  });

  it('eas.json store profiles build only beta / prod', () => {
    const eas = require('../../eas.json') as { build: Record<string, { env: Record<string, string> }> };
    expect(eas.build.preview!.env.EXPO_PUBLIC_APP_ENV).toBe('beta');
    expect(eas.build.production!.env.EXPO_PUBLIC_APP_ENV).toBe('prod');
    expect(eas.build.preview!.env.APP_ENV).toBe('beta');
    expect(eas.build.production!.env.APP_ENV).toBe('prod');
  });

  it.each([
    ['preview', 'staging'],
    ['production', 'staging'],
    ['preview', 'dev'],
  ])('app.config refuses EAS profile %s with APP_ENV=%s', (profile, appEnv) => {
    const saved = { ...process.env };
    process.env.EAS_BUILD_PROFILE = profile;
    process.env.EXPO_PUBLIC_APP_ENV = appEnv;
    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        expect(() => require('../../app.config')).toThrow(/STAGING_FORBIDDEN_IN_STORE_BUILD/);
      });
    } finally {
      process.env = saved;
    }
  });

  it('app.config accepts staging in the development profile', () => {
    const saved = { ...process.env };
    process.env.EAS_BUILD_PROFILE = 'development';
    process.env.EXPO_PUBLIC_APP_ENV = 'staging';
    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const cfg = require('../../app.config') as { default: (c: { config: object }) => { name: string } };
        expect(cfg.default({ config: {} }).name).toBe('Tagit (Staging)');
      });
    } finally {
      process.env = saved;
    }
  });
});
