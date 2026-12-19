/**
 * Per-request device assertion soft-check (spec §6.2 step 1 + §9 governing rule).
 * Headers (set by the app's lib/api.ts): x-tagit-platform, x-tagit-assertion, x-tagit-key-id.
 * The assertion is bound to sha256(raw request body). The result only DOWNGRADES trust — it never
 * blocks the request (simulators, de-Googled phones and App Review must keep working).
 */
import { sha256Hex } from './crypto.ts';
import type { AttestationAdapter, DeviceTrust } from './providers/types.ts';

export const DEVICE_HEADERS = {
  platform: 'x-tagit-platform',
  stableId: 'x-tagit-device',
  assertion: 'x-tagit-assertion',
  keyId: 'x-tagit-key-id',
} as const;

export interface AttestKeyStore {
  get(keyId: string): Promise<{ publicKeyPem: string; signCount: number } | null>;
  /** Moves the stored counter forward; false if it would not increase (replay). */
  record(keyId: string, signCount: number): Promise<boolean>;
}

export interface AssertionResult {
  trust: DeviceTrust;
  reason?: string;
  platform: 'ios' | 'android' | null;
}

export async function checkDeviceAssertion(
  req: Request,
  raw: string,
  attestation: AttestationAdapter,
  keys: AttestKeyStore,
): Promise<AssertionResult> {
  const platform = req.headers.get(DEVICE_HEADERS.platform);
  const token = req.headers.get(DEVICE_HEADERS.assertion);
  if (platform !== 'ios' && platform !== 'android') return { trust: 'unverified', reason: 'no_platform', platform: null };
  if (!token) return { trust: 'unverified', reason: 'no_assertion', platform };

  const keyId = req.headers.get(DEVICE_HEADERS.keyId) ?? undefined;
  const requestHash = await sha256Hex(raw);
  const stored = keyId ? await keys.get(keyId) : null;
  const r = await attestation.verifyAssertion({
    platform,
    token,
    keyId,
    requestHash,
    publicKeyPem: stored?.publicKeyPem,
    prevSignCount: stored?.signCount,
  });
  if (r.trust === 'attested' && keyId && r.signCount !== undefined && stored) {
    // Atomic forward-only counter: a concurrent replay of the same assertion loses here.
    if (!(await keys.record(keyId, r.signCount))) return { trust: 'failed', reason: 'sign_count_replay', platform };
  }
  return { trust: r.trust, reason: r.reason, platform };
}
