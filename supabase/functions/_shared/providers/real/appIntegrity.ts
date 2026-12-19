/**
 * Real attestation (beta/prod, spec §9.1) — never exercised live before Phase 6:
 *  - iOS App Attest: vendored node-app-attest@0.0.6 (attestation chain + nonce + App ID + signCount replay).
 *  - Android Play Integrity Standard: plain fetch to playintegrity.googleapis.com decodeIntegrityToken,
 *    authorised by a service-account JWT (RS256, WebCrypto). Verdict PLAY_RECOGNIZED + MEETS_DEVICE_INTEGRITY.
 *  - Apple DeviceCheck two bits (query/update) with an ES256 P8 JWT.
 * Soft degradation (§9 governing rule): any verification problem lowers trust; network/provider outages
 * give `unverified` (never `failed`) so outages never punish real users.
 */
import { Buffer } from 'node:buffer';

import { verifyAssertion, verifyAttestation } from '../../vendor/node-app-attest/index.js';
import { base64Decode, sha256Hex, signJwt } from '../../crypto.ts';
import type { AttestationAdapter, DeviceFlags, DeviceTrust } from '../types.ts';

export interface AppIntegrityConfig {
  appleTeamId: string;
  appleBundleId: string;
  /** Accept `appattestdevelop` keys (dev-client / TestFlight builds signed for development). */
  allowAppAttestDevelopment: boolean;
  appleKeyId: string;
  applePrivateKeyP8: string;
  androidPackageName: string;
  /** Base64 service-account JSON (GOOGLE_PLAY_INTEGRITY_SA_JSON). */
  playServiceAccountB64: string;
  /** DeviceCheck: api.development.devicecheck.apple.com for development builds. */
  deviceCheckHost?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export const PLAY_SCOPE = 'https://www.googleapis.com/auth/playintegrity';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Standard requests: the token must be fresh (Google recommends rejecting anything older than a few minutes). */
export const PLAY_MAX_AGE_MS = 5 * 60_000;

export interface PlayVerdictPayload {
  requestDetails?: { requestPackageName?: string; requestHash?: string; timestampMillis?: string };
  appIntegrity?: { appRecognitionVerdict?: string; packageName?: string };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
}

/** Pure verdict → trust mapping (unit-tested exhaustively). */
export function playVerdictToTrust(
  p: PlayVerdictPayload,
  expect: { packageName: string; requestHash: string; nowMs: number },
): { trust: DeviceTrust; reason?: string } {
  const rd = p.requestDetails ?? {};
  if (rd.requestPackageName !== expect.packageName) return { trust: 'failed', reason: 'package_mismatch' };
  if (rd.requestHash !== expect.requestHash) return { trust: 'failed', reason: 'request_hash_mismatch' };
  const ts = Number(rd.timestampMillis);
  if (!Number.isFinite(ts) || Math.abs(expect.nowMs - ts) > PLAY_MAX_AGE_MS) return { trust: 'failed', reason: 'stale_token' };
  if (p.appIntegrity?.appRecognitionVerdict !== 'PLAY_RECOGNIZED') return { trust: 'failed', reason: 'app_not_recognized' };
  const device = p.deviceIntegrity?.deviceRecognitionVerdict ?? [];
  if (device.includes('MEETS_DEVICE_INTEGRITY') || device.includes('MEETS_STRONG_INTEGRITY')) return { trust: 'attested' };
  if (device.includes('MEETS_BASIC_INTEGRITY')) return { trust: 'unverified', reason: 'basic_integrity_only' };
  return { trust: 'failed', reason: 'no_device_integrity' };
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export class AppIntegrityAttestationAdapter implements AttestationAdapter {
  readonly name = 'AppIntegrityAttestationAdapter';
  readonly isMock = false;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private googleToken: { value: string; expiresAt: number } | null = null;

  constructor(private readonly cfg: AppIntegrityConfig) {
    this.fetchFn = cfg.fetch ?? fetch;
    this.now = cfg.now ?? Date.now;
  }

  // ---------- Google OAuth (service account → access token) ----------
  private serviceAccount(): ServiceAccount {
    return JSON.parse(new TextDecoder().decode(base64Decode(this.cfg.playServiceAccountB64))) as ServiceAccount;
  }

  async googleAccessToken(): Promise<string> {
    if (this.googleToken && this.googleToken.expiresAt - 60_000 > this.now()) return this.googleToken.value;
    const sa = this.serviceAccount();
    const iat = Math.floor(this.now() / 1000);
    const assertion = await signJwt('RS256', sa.private_key, {
      iss: sa.client_email,
      scope: PLAY_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat,
      exp: iat + 3600,
    });
    const res = await this.fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!res.ok) throw new Error(`google token ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.googleToken = { value: body.access_token, expiresAt: this.now() + body.expires_in * 1000 };
    return body.access_token;
  }

  private async decodePlayToken(token: string): Promise<PlayVerdictPayload> {
    const access = await this.googleAccessToken();
    const res = await this.fetchFn(
      `https://playintegrity.googleapis.com/v1/${encodeURIComponent(this.cfg.androidPackageName)}:decodeIntegrityToken`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: JSON.stringify({ integrity_token: token }),
      },
    );
    if (!res.ok) throw Object.assign(new Error(`play integrity ${res.status}`), { status: res.status });
    return ((await res.json()) as { tokenPayloadExternal: PlayVerdictPayload }).tokenPayloadExternal;
  }

  private async verifyPlay(token: string, requestHash: string): Promise<{ trust: DeviceTrust; reason?: string }> {
    let payload: PlayVerdictPayload;
    try {
      payload = await this.decodePlayToken(token);
    } catch (e) {
      // 400 = malformed/forged token → failed; anything else is an outage → unverified (soft).
      return (e as { status?: number }).status === 400
        ? { trust: 'failed', reason: 'invalid_token' }
        : { trust: 'unverified', reason: 'provider_unavailable' };
    }
    return playVerdictToTrust(payload, { packageName: this.cfg.androidPackageName, requestHash, nowMs: this.now() });
  }

  // ---------- AttestationAdapter ----------
  async verifyAttestation(input: {
    platform: 'ios' | 'android';
    token: string;
    keyId?: string;
    challenge: string;
  }): ReturnType<AttestationAdapter['verifyAttestation']> {
    if (input.platform === 'android') {
      // The app binds the Standard request to sha256(nonce) (requestHash is limited to 500 chars).
      return this.verifyPlay(input.token, await sha256Hex(input.challenge));
    }
    if (!input.keyId) return { trust: 'failed' as const, reason: 'missing_key_id' };
    try {
      const r = verifyAttestation({
        attestation: Buffer.from(input.token, 'base64'),
        challenge: input.challenge,
        keyId: input.keyId,
        bundleIdentifier: this.cfg.appleBundleId,
        teamIdentifier: this.cfg.appleTeamId,
        allowDevelopmentEnvironment: this.cfg.allowAppAttestDevelopment,
      });
      return { trust: 'attested' as const, publicKeyPem: r.publicKey, receipt: new Uint8Array(r.receipt) };
    } catch (e) {
      return { trust: 'failed' as const, reason: `app_attest: ${(e as Error).message}` };
    }
  }

  async verifyAssertion(input: {
    platform: 'ios' | 'android';
    token: string;
    keyId?: string;
    requestHash: string;
    publicKeyPem?: string;
    prevSignCount?: number;
  }): ReturnType<AttestationAdapter['verifyAssertion']> {
    if (input.platform === 'android') return await this.verifyPlay(input.token, input.requestHash);
    if (!input.publicKeyPem) return { trust: 'unverified' as const, reason: 'unknown_key' };
    try {
      const r = verifyAssertion({
        assertion: Buffer.from(input.token, 'base64'),
        payload: input.requestHash,
        publicKey: input.publicKeyPem,
        bundleIdentifier: this.cfg.appleBundleId,
        teamIdentifier: this.cfg.appleTeamId,
        signCount: input.prevSignCount ?? 0,
      });
      return { trust: 'attested' as const, signCount: r.signCount };
    } catch (e) {
      return { trust: 'failed' as const, reason: `app_attest: ${(e as Error).message}` };
    }
  }

  // ---------- Apple DeviceCheck two bits ----------
  private async deviceCheck(path: 'query_two_bits' | 'update_two_bits', token: string, extra: Record<string, unknown>) {
    const jwt = await signJwt(
      'ES256',
      new TextDecoder().decode(base64Decode(this.cfg.applePrivateKeyP8)),
      { iss: this.cfg.appleTeamId, iat: Math.floor(this.now() / 1000) },
      { kid: this.cfg.appleKeyId },
    );
    const host = this.cfg.deviceCheckHost ?? 'api.devicecheck.apple.com';
    return this.fetchFn(`https://${host}/v1/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ device_token: token, transaction_id: crypto.randomUUID(), timestamp: this.now(), ...extra }),
    });
  }

  async queryDeviceFlags(deviceCheckToken: string): Promise<DeviceFlags | null> {
    try {
      const res = await this.deviceCheck('query_two_bits', deviceCheckToken, {});
      if (!res.ok) return null;
      const text = await res.text();
      // Apple answers 200 with a plain-text "Failed to find bit state" for never-set devices.
      if (!text.trim().startsWith('{')) return { freeTrialConsumed: false, abuseFlag: false };
      const body = JSON.parse(text) as { bit0?: boolean; bit1?: boolean };
      return { freeTrialConsumed: body.bit0 === true, abuseFlag: body.bit1 === true };
    } catch {
      return null;
    }
  }

  async updateDeviceFlags(deviceCheckToken: string, flags: DeviceFlags): Promise<boolean> {
    try {
      const res = await this.deviceCheck('update_two_bits', deviceCheckToken, { bit0: flags.freeTrialConsumed, bit1: flags.abuseFlag });
      await res.body?.cancel();
      return res.ok;
    } catch {
      return false;
    }
  }
}
