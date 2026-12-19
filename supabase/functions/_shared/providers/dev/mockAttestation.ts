/**
 * MockAttestationAdapter (APP_ENV=dev, spec §3.4.1 / §9): the client mock sends
 * `mock-attest:{tier}:{challenge}` / `mock-assert:{tier}:{requestHash}`; the Dev Menu tier maps
 * strong → attested, degraded → unverified, emulator → failed. A token bound to the wrong
 * challenge/hash, or any non-mock token, is `failed` — so replay/binding logic is exercised locally.
 */
import type { AttestationAdapter, DeviceTrust } from '../types.ts';

const TIER_TRUST: Record<string, DeviceTrust> = { strong: 'attested', degraded: 'unverified', emulator: 'failed' };

export function parseMockToken(kind: 'attest' | 'assert', token: string): { tier: string; bound: string } | null {
  const m = token.match(new RegExp(`^mock-${kind}:(strong|degraded|emulator):(.+)$`));
  return m ? { tier: m[1]!, bound: m[2]! } : null;
}

export class MockAttestationAdapter implements AttestationAdapter {
  readonly name = 'MockAttestationAdapter';
  readonly isMock = true;

  verifyAttestation(input: { token: string; challenge: string; keyId?: string }): ReturnType<AttestationAdapter['verifyAttestation']> {
    const t = parseMockToken('attest', input.token);
    if (!t || t.bound !== input.challenge) return Promise.resolve({ trust: 'failed', reason: 'mock_token_mismatch' });
    const trust = TIER_TRUST[t.tier]!;
    return Promise.resolve({
      trust,
      // A stable fake key so the dev flow stores an app_attest_keys row like iOS does.
      publicKeyPem: trust === 'attested' && input.keyId ? `mock-public-key:${input.keyId}` : undefined,
    });
  }

  verifyAssertion(input: { token: string; requestHash: string; prevSignCount?: number }): ReturnType<AttestationAdapter['verifyAssertion']> {
    const t = parseMockToken('assert', input.token);
    if (!t || t.bound !== input.requestHash) return Promise.resolve({ trust: 'failed', reason: 'mock_token_mismatch' });
    return Promise.resolve({ trust: TIER_TRUST[t.tier]!, signCount: (input.prevSignCount ?? 0) + 1 });
  }

  /** Dev has no Apple DeviceCheck: quota bits live only in Postgres. */
  queryDeviceFlags() {
    return Promise.resolve(null);
  }

  updateDeviceFlags() {
    return Promise.resolve(false);
  }
}
