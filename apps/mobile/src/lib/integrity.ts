/**
 * Device registration (spec §9.1): attestation-challenge → AttestationAdapter.attest(nonce) →
 * attestation-register. Run once per install (and again if the server reports the key unknown).
 * The device_key is computed strictly server-side from the stable id + pepper; the client never sees it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { getProviders } from '@/providers';

import { ASSERTION_TIMEOUT_MS, callFunction, withTimeout } from './api';

export type DeviceTrust = 'attested' | 'unverified' | 'failed' | 'flagged';

const REGISTERED_KEY = 'tagit.device.registered';

export interface ChallengeResponse {
  nonce: string;
  expires_at: string;
}

export interface RegisterResponse {
  trust: DeviceTrust;
}

export async function registerDevice(): Promise<DeviceTrust> {
  const { attestation } = getProviders();
  const { nonce } = await callFunction<ChallengeResponse>('attestation-challenge', { purpose: 'attest' });
  const stableId = await attestation.getStableLocalId();
  let attested: Awaited<ReturnType<typeof attestation.attest>> | null = null;
  try {
    attested = await withTimeout(attestation.attest(nonce), ASSERTION_TIMEOUT_MS);
  } catch {
    // Unsupported device / simulator / de-Googled phone: register without a token → trust "unverified".
  }
  const res = await callFunction<RegisterResponse>('attestation-register', {
    nonce,
    platform: attestation.platform,
    stable_id: stableId,
    token: attested?.token ?? null,
    key_id: attested?.keyId ?? null,
    device_check_token: attested?.deviceCheckToken ?? null,
  });
  await AsyncStorage.setItem(REGISTERED_KEY, res.trust);
  return res.trust;
}

/** Registers on first launch only; returns the cached trust afterwards. */
export async function ensureDeviceRegistered(): Promise<DeviceTrust> {
  const cached = (await AsyncStorage.getItem(REGISTERED_KEY)) as DeviceTrust | null;
  return cached ?? registerDevice();
}
