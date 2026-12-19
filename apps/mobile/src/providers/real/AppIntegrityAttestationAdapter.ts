/**
 * Real attestation (beta/prod, spec §9.1):
 *  - iOS: App Attest via @expo/app-integrity (key in the Secure Enclave, id in the Keychain);
 *    stable id = Keychain UUID (survives reinstall); DeviceCheck token via the local Swift module.
 *  - Android: Play Integrity Standard (prepare once, re-prepare on ERR_APP_INTEGRITY_PROVIDER_INVALID);
 *    stable id = ANDROID_ID (hashed server-side with the pepper).
 * Failures degrade trust server-side; they never block the user (soft degradation).
 */
import * as AppIntegrity from '@expo/app-integrity';
import { getAndroidId } from 'expo-application';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { generateDeviceCheckToken } from '../../../modules/device-check';
import type { AttestationAdapter, Platform } from '../types';

const KEYCHAIN_ID = 'tagit.device.stable_id';
const ATTEST_KEY_ID = 'tagit.appattest.key_id';
const PROVIDER_INVALID = 'ERR_APP_INTEGRITY_PROVIDER_INVALID';

/** Minimal native surface (lets tests inject fakes). */
export interface IntegrityNative {
  isSupported: boolean;
  generateKeyAsync(): Promise<string>;
  attestKeyAsync(keyId: string, challenge: string): Promise<string>;
  generateAssertionAsync(keyId: string, challenge: string): Promise<string>;
  prepareIntegrityTokenProviderAsync(cloudProjectNumber: string): Promise<void>;
  requestIntegrityCheckAsync(requestHash: string): Promise<string>;
}

export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface AttestationDeps {
  platform: Platform;
  cloudProjectNumber: string;
  native: IntegrityNative;
  store: KeyValueStore;
  androidId: () => string | null;
  uuid: () => string;
  sha256Hex: (s: string) => Promise<string>;
  deviceCheckToken: () => Promise<string | null>;
}

export class AppIntegrityAttestationAdapter implements AttestationAdapter {
  readonly name = 'AppIntegrityAttestationAdapter';
  readonly isMock = false;
  readonly platform: Platform;
  private prepared: Promise<void> | null = null;

  constructor(private readonly deps: AttestationDeps) {
    this.platform = deps.platform;
  }

  async getStableLocalId(): Promise<string> {
    if (this.platform === 'android') {
      const id = this.deps.androidId();
      if (id) return id;
    }
    // iOS (and Android without ANDROID_ID): Keychain/Keystore-backed UUID.
    const existing = await this.deps.store.getItemAsync(KEYCHAIN_ID);
    if (existing) return existing;
    const id = this.deps.uuid();
    await this.deps.store.setItemAsync(KEYCHAIN_ID, id);
    return id;
  }

  private prepare(force = false): Promise<void> {
    if (force || !this.prepared) {
      this.prepared = this.deps.native.prepareIntegrityTokenProviderAsync(this.deps.cloudProjectNumber).catch((e) => {
        this.prepared = null;
        throw e;
      });
    }
    return this.prepared;
  }

  /** Play Integrity Standard request, re-preparing once if the provider went stale. */
  private async playIntegrity(requestHash: string): Promise<string> {
    // Not connected (e.g. Phase 6A staging without a Google Cloud project number): fail fast, never call Play.
    if (!this.deps.cloudProjectNumber) throw new Error('PLAY_INTEGRITY_NOT_CONFIGURED');
    await this.prepare();
    try {
      return await this.deps.native.requestIntegrityCheckAsync(requestHash);
    } catch (e) {
      if ((e as { code?: string }).code !== PROVIDER_INVALID) throw e;
      await this.prepare(true);
      return this.deps.native.requestIntegrityCheckAsync(requestHash);
    }
  }

  async attest(challenge: string): Promise<{ token: string; keyId?: string; deviceCheckToken?: string | null }> {
    if (this.platform === 'android') {
      return { token: await this.playIntegrity(await this.deps.sha256Hex(challenge)) };
    }
    if (!this.deps.native.isSupported) throw new Error('APP_ATTEST_UNSUPPORTED');
    // A fresh key per registration: App Attest keys are single-attestation.
    const keyId = await this.deps.native.generateKeyAsync();
    const token = await this.deps.native.attestKeyAsync(keyId, challenge);
    await this.deps.store.setItemAsync(ATTEST_KEY_ID, keyId);
    return { token, keyId, deviceCheckToken: await this.deps.deviceCheckToken() };
  }

  async assert(requestHash: string): Promise<{ token: string; keyId?: string }> {
    if (this.platform === 'android') return { token: await this.playIntegrity(requestHash) };
    const keyId = await this.deps.store.getItemAsync(ATTEST_KEY_ID);
    if (!keyId) throw new Error('APP_ATTEST_NOT_REGISTERED');
    return { token: await this.deps.native.generateAssertionAsync(keyId, requestHash), keyId };
  }
}

export function createAppIntegrityAttestationAdapter(platform: Platform, cloudProjectNumber: string): AppIntegrityAttestationAdapter {
  return new AppIntegrityAttestationAdapter({
    platform,
    cloudProjectNumber,
    native: AppIntegrity,
    store: SecureStore,
    androidId: () => (platform === 'android' ? getAndroidId() : null),
    uuid: randomUUID,
    sha256Hex: (s) => digestStringAsync(CryptoDigestAlgorithm.SHA256, s),
    deviceCheckToken: generateDeviceCheckToken,
  });
}
