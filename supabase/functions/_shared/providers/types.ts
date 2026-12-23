/**
 * Server-side provider interfaces (spec §3.4 rule 1). Edge Function handlers call ONLY these —
 * never a vendor SDK or URL directly. Each has a dev mock (providers/dev) and a real adapter (providers/real).
 */
import type { AdapterInfo, VisionProviderName } from '@tagit/shared/env.ts';

import type { QuestionMode, StageA } from '@tagit/shared/schemas/stageA.ts';

export type { StageA };

export interface VisionRequest {
  images: { slot: 'front' | 'detail' | 'label'; mimeType: 'image/webp'; base64?: string; signedUrl?: string }[];
  ocrText?: string;
  barcodeGtin?: string;
  locale: 'he' | 'en';
  tier: 'fast' | 'escalation'; // fast = 1 photo; escalation = up to 3 photos
  timeoutMs: number;
  /** AI_QUESTIONS=on: 'ai' = also write the 3 questions, 'none' = identify only (docs/AI_QUESTIONS.md). */
  questionMode?: QuestionMode;
  /** dHash of Photo 1 (hex) — the dev mock picks its default fixture item from it. */
  dhash?: string;
  /** Dev Menu scenario (honoured only by MockVisionAdapter in APP_ENV=dev). */
  devScenario?: string;
  /** Overrides the provider's fast/escalation model id (fallback provider uses its own fast model). */
  model?: string;
}

export interface VisionResult {
  stageA: StageA;
  provider: VisionProviderName;
  model: string;
  latencyMs: number;
  usage?: { inputTokens: number; outputTokens: number };
}

export interface VisionProviderAdapter extends AdapterInfo {
  readonly provider: VisionProviderName;
  identify(req: VisionRequest): Promise<VisionResult>;
}

export type CompKind = 'tagit_sold' | 'sold' | 'active_used' | 'new_retail';

export interface Comp {
  source: string;
  kind: CompKind;
  title: string;
  price: number;
  shipping: number;
  currency: 'ILS' | 'USD';
  condition: string | null;
  observedAt: string;
  url: string | null;
  /** Saved rows only: which version of the listing check they passed (scan/comps.ts COMPS_REV). */
  rev?: number;
}

export interface CompsQuery {
  canonicalKey: string;
  searchQueries: { en: string[]; he: string[] };
  gtin: string | null;
  region: 'IL' | 'US';
  tier: 'lite' | 'full';
  needsVisualSearch: boolean;
  /** Short-lived signed URL of Photo 1 (Lens visual search). */
  imageUrl: string | null;
  timeoutMs: number;
  /** Restrict to vendor groups (orchestrator high-variance top-up asks for sold only). */
  parts?: ('lens' | 'retail' | 'active' | 'sold')[];
  /** Dev only: lets the mock simulate latency / scenarios. */
  devScenario?: string;
}

export interface CompsResult {
  comps: Comp[];
  /** Visual-search titles (Lens top results) for the brand cross-check (§9.2). */
  lensTitles: string[];
  /** Vendors that answered / failed (telemetry + cost tracking). */
  /** `error`: short failure reason (HTTP status / timeout / not configured), never a secret. */
  sources: { name: string; ok: boolean; count: number; ms: number; error?: string }[];
  /** The search went badly (no usable new prices, or the listings could not be checked): keep it only briefly. */
  weak?: boolean;
}

export interface CompsProviderAdapter extends AdapterInfo {
  /** false when no paid sold-comps vendor is connected (CompsAPI / Trawl are optional): skip sold top-ups. */
  readonly soldAvailable?: boolean;
  fetchComps(query: CompsQuery): Promise<CompsResult>;
}

export interface SignedUpload {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresInSeconds: number;
}

export interface StorageAdapter extends AdapterInfo {
  createSignedUpload(key: string, contentType: 'image/webp', contentLength: number): Promise<SignedUpload>;
  signedGetUrl(key: string, expiresInSeconds: number): Promise<string>;
  /** Server-side read (sha256 re-check, base64 for providers that need inline bytes); null if absent. */
  getObject(key: string): Promise<Uint8Array | null>;
  /** Overwrites an existing target. */
  copy(fromKey: string, toKey: string): Promise<void>;
  /** Deletes every object under a prefix; returns the number removed. */
  deletePrefix(prefix: string): Promise<number>;
  publicUrl(key: string): string;
}

export type DeviceTrust = 'attested' | 'unverified' | 'failed';

/** Apple DeviceCheck two bits (spec §9.1): bit0 = FREE_TRIAL_CONSUMED, bit1 = ABUSE_FLAG. */
export interface DeviceFlags {
  freeTrialConsumed: boolean;
  abuseFlag: boolean;
}

export interface AttestationAdapter extends AdapterInfo {
  /** One-time registration. iOS: App Attest attestation (challenge = nonce); Android: Play Integrity token bound to sha256(nonce). */
  verifyAttestation(input: { platform: 'ios' | 'android'; token: string; keyId?: string; challenge: string }): Promise<{
    trust: DeviceTrust;
    publicKeyPem?: string;
    receipt?: Uint8Array;
    reason?: string;
  }>;
  /**
   * Per-request check over the request body hash. iOS needs the key registered at attestation
   * (public key + last signCount, for replay protection); Android re-verifies a Play Integrity token.
   */
  verifyAssertion(input: {
    platform: 'ios' | 'android';
    token: string;
    keyId?: string;
    requestHash: string;
    publicKeyPem?: string;
    prevSignCount?: number;
  }): Promise<{ trust: DeviceTrust; signCount?: number; reason?: string }>;
  /** Apple DeviceCheck bits for an iOS device token; null when unavailable (Android, no token, API error). */
  queryDeviceFlags(deviceCheckToken: string): Promise<DeviceFlags | null>;
  updateDeviceFlags(deviceCheckToken: string, flags: DeviceFlags): Promise<boolean>;
}

export interface WebhookVerification {
  valid: boolean;
  reason?: 'bad_signature' | 'stale_timestamp' | 'malformed';
}

export interface BillingAdapter extends AdapterInfo {
  /** RevenueCat HMAC (t=…,v1=…) over "<t>.<raw_body>"; dev uses the local dev secret. */
  verifyWebhook(rawBody: Uint8Array, signatureHeader: string | null, nowMs: number): Promise<WebhookVerification>;
  /** REST v2 fallback lookup on webhook lag. */
  fetchActiveEntitlement(appUserId: string): Promise<{ active: boolean; expiresAt: string | null }>;
}

export interface AdAdapter extends AdapterInfo {
  /** AdMob SSV ECDSA verification over the raw query (dev: HMAC with DEV_SSV_SIGNING_SECRET). */
  verifySsv(rawQuery: string): Promise<boolean>;
}

export interface AuthAdapter extends AdapterInfo {
  /** Sign in with Apple token revocation on account delete (dev: skipped + logged). */
  revokeAppleToken(userId: string): Promise<void>;
}

export interface TelemetryAdapter extends AdapterInfo {
  event(name: string, props?: Record<string, unknown>): void;
  error(error: unknown, context?: Record<string, unknown>): void;
}

export interface PushAdapter extends AdapterInfo {
  send(tokens: string[], message: { title: string; body: string; data?: Record<string, string> }): Promise<void>;
}

export interface ServerProviders {
  vision: VisionProviderAdapter;
  comps: CompsProviderAdapter;
  storage: StorageAdapter;
  attestation: AttestationAdapter;
  billing: BillingAdapter;
  ads: AdAdapter;
  auth: AuthAdapter;
  telemetry: TelemetryAdapter;
  push: PushAdapter;
}

export class NotYetImplementedError extends Error {
  constructor(adapter: string, method: string, phase: number) {
    super(`${adapter}.${method} is implemented in build phase ${phase}`);
    this.name = 'NotYetImplementedError';
  }
}
