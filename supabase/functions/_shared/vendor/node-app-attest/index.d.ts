// Types for the vendored node-app-attest@0.0.6 (see ./LICENSE).
import type { Buffer } from 'node:buffer';
export interface VerifyAttestationParams {
  attestation: Buffer;
  challenge: string;
  keyId: string;
  bundleIdentifier: string;
  teamIdentifier: string;
  allowDevelopmentEnvironment?: boolean;
}
export interface VerifyAttestationResult {
  keyId: string;
  publicKey: string;
  receipt: Buffer;
  environment: 'production' | 'development';
}
export interface VerifyAssertionParams {
  assertion: Buffer;
  payload: string;
  publicKey: string;
  bundleIdentifier: string;
  teamIdentifier: string;
  signCount: number;
}
export function verifyAttestation(params: VerifyAttestationParams): VerifyAttestationResult;
export function verifyAssertion(params: VerifyAssertionParams): { signCount: number };
