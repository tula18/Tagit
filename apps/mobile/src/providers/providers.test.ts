import { ENV_ERROR, EnvSafetyError } from '@tagit/shared/env';

import { buildClientEnv, rewriteLocalhostForAndroid } from './config';
import { assertDevOnly, assertEnvSafety, createProviders } from './index';

const isCode = (code: string) => (e: unknown) => e instanceof EnvSafetyError && e.code === code;

const devRaw = {
  EXPO_PUBLIC_APP_ENV: 'dev',
  EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'local-anon',
};

const fullBetaRaw: Record<string, string> = {
  EXPO_PUBLIC_APP_ENV: 'beta',
  EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'a',
  EXPO_PUBLIC_R2_PUBLIC_URL: 'https://media.tagit.app',
  EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER: '1',
  EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'k',
  EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: 'k',
  EXPO_PUBLIC_ADMOB_IOS_APP_ID: 'k',
  EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: 'k',
  EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID: 'k',
  EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID: 'k',
  EXPO_PUBLIC_SENTRY_DSN: 'k',
  EXPO_PUBLIC_POSTHOG_KEY: 'k',
  EXPO_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
};

describe('getProviders factory', () => {
  it('selects mock adapters in dev with zero beta secrets', () => {
    const env = buildClientEnv(devRaw, true, 'ios');
    const p = createProviders(env);
    expect(Object.values(p).every((a) => a.isMock)).toBe(true);
    expect(p.billing.name).toBe('MockBillingAdapter');
    expect(() => assertEnvSafety(env, p, devRaw)).not.toThrow();
  });

  it.each(['beta', 'prod'])('selects only real adapters in %s', (appEnv) => {
    const env = buildClientEnv({ ...fullBetaRaw, EXPO_PUBLIC_APP_ENV: appEnv }, false, 'ios');
    const p = createProviders(env);
    expect(Object.values(p).some((a) => a.isMock)).toBe(false);
    expect(() => assertEnvSafety(env, p, { ...fullBetaRaw, EXPO_PUBLIC_APP_ENV: appEnv })).not.toThrow();
  });

  it.each(['beta', 'prod'] as const)('throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV if a mock adapter is used in %s', (appEnv) => {
    const env = buildClientEnv({ ...fullBetaRaw, EXPO_PUBLIC_APP_ENV: appEnv }, false, 'ios');
    const devProviders = createProviders(buildClientEnv(devRaw, true, 'ios'));
    expect(() => assertEnvSafety(env, devProviders, { ...fullBetaRaw, EXPO_PUBLIC_APP_ENV: appEnv })).toThrow(
      expect.objectContaining({ code: ENV_ERROR.DEV_MOCKS_FORBIDDEN }),
    );
  });

  it.each(['beta', 'prod'] as const)('refuses the Dev Menu in %s', (appEnv) => {
    expect(() => assertDevOnly(appEnv, 'Dev Menu')).toThrow(expect.objectContaining({ code: ENV_ERROR.DEV_MOCKS_FORBIDDEN }));
  });

  it('allows the Dev Menu in dev', () => expect(() => assertDevOnly('dev', 'Dev Menu')).not.toThrow());

  it('fails fast listing missing client secrets in beta', () => {
    const raw = { EXPO_PUBLIC_APP_ENV: 'beta' };
    const env = buildClientEnv(raw, false, 'android');
    let err: unknown;
    try {
      assertEnvSafety(env, createProviders(env), raw);
    } catch (e) {
      err = e;
    }
    expect(isCode(ENV_ERROR.MISSING_SECRETS)(err)).toBe(true);
    expect((err as EnvSafetyError).details).toContain('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  });

  it('defaults a release build with no APP_ENV to prod (no mocks)', () => {
    expect(buildClientEnv({}, false, 'ios').appEnv).toBe('prod');
    expect(buildClientEnv({}, true, 'ios').appEnv).toBe('dev');
  });
});

describe('Android emulator host rewrite', () => {
  it('rewrites loopback to 10.0.2.2 in dev on Android only', () => {
    expect(rewriteLocalhostForAndroid('http://127.0.0.1:54321', 'dev', 'android', '10.0.2.2')).toBe('http://10.0.2.2:54321');
    expect(rewriteLocalhostForAndroid('http://localhost:54321/x', 'dev', 'android', '10.0.2.2')).toBe('http://10.0.2.2:54321/x');
    expect(rewriteLocalhostForAndroid('http://127.0.0.1:54321', 'dev', 'ios', '10.0.2.2')).toBe('http://127.0.0.1:54321');
    expect(rewriteLocalhostForAndroid('https://x.supabase.co', 'beta', 'android', '10.0.2.2')).toBe('https://x.supabase.co');
  });
});
