/**
 * Staging tester pass (owner decision 2026-12-19, ASSUMPTIONS.md). Signed-in accounts whose verified email
 * is listed in STAGING_TESTER_EMAILS get unlimited scans and Price Checks with no hourly scan limit — in
 * APP_ENV=staging ONLY. The locked quota limits and anti-cheat ceilings are unchanged for everyone else
 * and in every other environment: beta/prod refuse to start if the variable is set at all.
 */
import type { AuthUser } from './fn.ts';

export const TESTER_EMAILS_KEY = 'STAGING_TESTER_EMAILS';

type Get = (key: string) => string | undefined;

export function testerEmails(get: Get): string[] {
  return (get(TESTER_EMAILS_KEY) ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isStagingTester(appEnv: string, get: Get, user: AuthUser | null): boolean {
  if (appEnv !== 'staging' || !user || user.isAnonymous || !user.email) return false;
  return testerEmails(get).includes(user.email.trim().toLowerCase());
}

/** beta/prod: a tester list must never exist there (fails startup, like a mock or staging adapter). */
export function assertNoTesterPassOutsideStaging(appEnv: string, get: Get): void {
  if (appEnv === 'staging' || appEnv === 'dev') return;
  if (testerEmails(get).length) throw new Error(`STAGING_TESTER_OUTSIDE_STAGING: ${TESTER_EMAILS_KEY} is set with APP_ENV=${appEnv}`);
}
