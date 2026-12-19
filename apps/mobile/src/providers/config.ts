/**
 * Client env snapshot. EXPO_PUBLIC_* vars are inlined at bundle time, so each must be
 * read with a static `process.env.EXPO_PUBLIC_X` expression (no dynamic access).
 */
import { type AppEnv, resolveClientAppEnv } from '@tagit/shared/env';
import { Platform } from 'react-native';

export interface ClientEnv {
  appEnv: AppEnv;
  supabaseUrl: string;
  supabaseAnonKey: string;
  r2PublicUrl: string;
  devAndroidHost: string;
  googleCloudProjectNumber: string;
  revenueCatIosKey: string;
  revenueCatAndroidKey: string;
  admobIosRewardedUnitId: string;
  admobAndroidRewardedUnitId: string;
  sentryDsn: string;
  posthogKey: string;
  posthogHost: string;
}

/** Raw values exactly as inlined; exported for validation (missing-secret listing). */
export const rawClientEnv: Record<string, string | undefined> = {
  EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  EXPO_PUBLIC_R2_PUBLIC_URL: process.env.EXPO_PUBLIC_R2_PUBLIC_URL,
  EXPO_PUBLIC_DEV_ANDROID_HOST: process.env.EXPO_PUBLIC_DEV_ANDROID_HOST,
  EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER: process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER,
  EXPO_PUBLIC_REVENUECAT_IOS_KEY: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY,
  EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY,
  EXPO_PUBLIC_ADMOB_IOS_APP_ID: process.env.EXPO_PUBLIC_ADMOB_IOS_APP_ID,
  EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID,
  EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID: process.env.EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID,
  EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID: process.env.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID,
  EXPO_PUBLIC_SENTRY_DSN: process.env.EXPO_PUBLIC_SENTRY_DSN,
  EXPO_PUBLIC_POSTHOG_KEY: process.env.EXPO_PUBLIC_POSTHOG_KEY,
  EXPO_PUBLIC_POSTHOG_HOST: process.env.EXPO_PUBLIC_POSTHOG_HOST,
};

/**
 * In dev on the Android emulator, 127.0.0.1 is the emulator itself — rewrite to the host alias (10.0.2.2).
 * iOS Simulator shares the Mac's loopback, so it keeps 127.0.0.1.
 */
export function rewriteLocalhostForAndroid(url: string, appEnv: AppEnv, os: string, androidHost: string): string {
  if (appEnv !== 'dev' || os !== 'android' || !androidHost) return url;
  return url.replace(/^(https?:\/\/)(127\.0\.0\.1|localhost)(?=[:/]|$)/, `$1${androidHost}`);
}

export function buildClientEnv(
  raw: Record<string, string | undefined>,
  isDebugBuild: boolean,
  os: string,
): ClientEnv {
  const appEnv = resolveClientAppEnv(raw.EXPO_PUBLIC_APP_ENV, isDebugBuild);
  const v = (k: string) => (raw[k] ?? '').trim();
  const androidHost = v('EXPO_PUBLIC_DEV_ANDROID_HOST') || '10.0.2.2';
  return {
    appEnv,
    supabaseUrl: rewriteLocalhostForAndroid(v('EXPO_PUBLIC_SUPABASE_URL'), appEnv, os, androidHost),
    supabaseAnonKey: v('EXPO_PUBLIC_SUPABASE_ANON_KEY'),
    r2PublicUrl: v('EXPO_PUBLIC_R2_PUBLIC_URL'),
    devAndroidHost: androidHost,
    googleCloudProjectNumber: v('EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER'),
    revenueCatIosKey: v('EXPO_PUBLIC_REVENUECAT_IOS_KEY'),
    revenueCatAndroidKey: v('EXPO_PUBLIC_REVENUECAT_ANDROID_KEY'),
    admobIosRewardedUnitId: v('EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID'),
    admobAndroidRewardedUnitId: v('EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID'),
    sentryDsn: v('EXPO_PUBLIC_SENTRY_DSN'),
    posthogKey: v('EXPO_PUBLIC_POSTHOG_KEY'),
    posthogHost: v('EXPO_PUBLIC_POSTHOG_HOST'),
  };
}

let cached: ClientEnv | null = null;

export function getClientEnv(): ClientEnv {
  cached ??= buildClientEnv(rawClientEnv, __DEV__, Platform.OS);
  return cached;
}
