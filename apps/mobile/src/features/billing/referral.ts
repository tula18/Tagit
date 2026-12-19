/**
 * Referral deep links (https://tagit.app/r/<code> or tagit://r/<code>): the code is kept locally and
 * claimed via /referral-claim once the user has a real (non-guest) account. The server enforces every
 * anti-abuse rule (attested device, fresh account, caps); the client only forwards the code.
 */
import { parseReferralCode } from '@tagit/shared/billing';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { callFunction } from '@/lib/api';
import { getProviders } from '@/providers';

import { isGuest } from './api';

const KEY = 'tagit.pendingReferral';

export async function rememberReferral(raw: string): Promise<boolean> {
  const code = parseReferralCode(raw);
  if (!code) return false;
  await AsyncStorage.setItem(KEY, code);
  return true;
}

let inFlight: Promise<string | null> | null = null;

/** Returns the claim status ('pending' | 'rejected' | …) or null when nothing was claimed. */
export function claimPendingReferral(): Promise<string | null> {
  inFlight ??= (async () => {
    const code = await AsyncStorage.getItem(KEY);
    if (!code || (await isGuest())) return null;
    try {
      const r = await callFunction<{ status: string; reason?: string | null }>('referral-claim', { code }, { attest: true });
      await AsyncStorage.removeItem(KEY); // one attempt per code: rejected codes are not retried
      getProviders().telemetry.track('referral_claim', { status: r.status, reason: r.reason ?? null });
      return r.status;
    } catch (e) {
      getProviders().telemetry.captureException(e, { where: 'referral-claim' });
      return null;
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
