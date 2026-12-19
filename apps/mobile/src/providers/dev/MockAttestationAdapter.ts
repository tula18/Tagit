import { Platform } from 'react-native';

import type { AttestationAdapter, AttestationTrustTier } from '../types';

/**
 * Dev attestation: returns tokens that encode the Dev Menu trust tier. The server mock maps
 * strong → attested, degraded → unverified, emulator → failed (§3.4.1). No native calls.
 */
export class MockAttestationAdapter implements AttestationAdapter {
  readonly name = 'MockAttestationAdapter';
  readonly isMock = true;
  readonly platform = Platform.OS === 'ios' ? 'ios' : 'android';
  private tier: AttestationTrustTier = 'strong';

  setTier(tier: AttestationTrustTier): void {
    this.tier = tier;
  }

  async getStableLocalId(): Promise<string> {
    return `dev-device-${this.platform}`;
  }

  async attest(challenge: string): Promise<{ token: string; keyId: string }> {
    return { token: `mock-attest:${this.tier}:${challenge}`, keyId: `dev-key-${this.platform}` };
  }

  async assert(requestHash: string): Promise<{ token: string; keyId: string }> {
    return { token: `mock-assert:${this.tier}:${requestHash}`, keyId: `dev-key-${this.platform}` };
  }
}
