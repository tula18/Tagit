/**
 * Client-side provider interfaces (spec §3.4 rule 1). Screens and hooks call ONLY these —
 * never an SDK or vendor URL directly. Each has a dev mock (providers/dev) and a real adapter (providers/real).
 */
import type { AdapterInfo } from '@tagit/shared/env';

export type AttestationTrustTier = 'strong' | 'degraded' | 'emulator';
export type Platform = 'ios' | 'android';

export interface AuthAdapter extends AdapterInfo {
  /** Guest session (Supabase Anonymous Sign-In). */
  signInAnonymously(): Promise<void>;
  /** Email Magic Link (dev: captured by the local mail UI). */
  sendMagicLink(email: string): Promise<void>;
  /** Sign in with Apple; links the current anonymous user when present. */
  signInWithApple(): Promise<void>;
  /** Google Sign-In; links the current anonymous user when present. */
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
}

export interface SignedUploadTarget {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
}

export interface StorageAdapter extends AdapterInfo {
  /** PUT a local file to a server-issued signed URL (R2 presigned PUT or local Supabase Storage signed upload). */
  uploadToSignedUrl(target: SignedUploadTarget, fileUri: string): Promise<void>;
  /** Public URL for a `public-listings/` key. */
  publicUrl(key: string): string;
}

export type BillingPlan = 'free' | 'pro_monthly' | 'pro_annual' | 'trial';
export type BillingProduct = 'pro_monthly' | 'pro_annual' | 'scan_pack_5';

export interface BillingStatus {
  plan: BillingPlan;
  expiresAt: string | null;
}

export interface BillingAdapter extends AdapterInfo {
  configure(appUserId: string): Promise<void>;
  getStatus(): Promise<BillingStatus>;
  purchase(product: BillingProduct): Promise<BillingStatus>;
  restore(): Promise<BillingStatus>;
}

export type RewardedAdOutcome = 'rewarded' | 'dismissed' | 'no_fill';

export interface AdAdapter extends AdapterInfo {
  /** Background preload on app start (never for Pro users). Resolves false on NO_FILL. */
  preload(): Promise<boolean>;
  /** Shows a rewarded ad bound to a server-issued one-time ad_session nonce (AdMob custom_data). */
  showRewarded(adSession: string, userId: string): Promise<RewardedAdOutcome>;
}

export interface AttestationAdapter extends AdapterInfo {
  readonly platform: Platform;
  /** Stable local identifier (iOS Keychain UUID / Android ANDROID_ID) — hashed server-side with the pepper. */
  getStableLocalId(): Promise<string>;
  /**
   * One-time registration (App Attest key attestation / Play Integrity token) for a server challenge.
   * iOS also returns an Apple DeviceCheck token (2-bit reinstall-proof flags) when available.
   */
  attest(challenge: string): Promise<{ token: string; keyId?: string; deviceCheckToken?: string | null }>;
  /** Per-request assertion over a request hash. */
  assert(requestHash: string): Promise<{ token: string; keyId?: string }>;
}

export type TelemetryProps = Record<string, string | number | boolean | null>;

export interface TelemetryAdapter extends AdapterInfo {
  init(): void;
  identify(userId: string | null): void;
  track(event: string, props?: TelemetryProps): void;
  captureException(error: unknown, context?: TelemetryProps): void;
}

export interface PushAdapter extends AdapterInfo {
  /** Returns the push token, or null when permission is denied/unavailable. */
  register(): Promise<string | null>;
}

export interface Providers {
  auth: AuthAdapter;
  storage: StorageAdapter;
  billing: BillingAdapter;
  ads: AdAdapter;
  attestation: AttestationAdapter;
  telemetry: TelemetryAdapter;
  push: PushAdapter;
}

/** Thrown by adapter methods whose implementation lands in a later build phase. */
export class NotYetImplementedError extends Error {
  constructor(adapter: string, method: string, phase: number) {
    super(`${adapter}.${method} is implemented in build phase ${phase}`);
    this.name = 'NotYetImplementedError';
  }
}
