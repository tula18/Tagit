/**
 * SKIPPED adapters: APP_ENV=staging only (zero-card cloud staging, Phase 6A).
 *
 * A service whose keys are not connected yet is never faked. Each adapter here either
 *  - refuses with ServiceSkippedError (→ HTTP 503 SERVICE_SKIPPED with a clear staging notice), or
 *  - reports the honest "unavailable" result its contract already defines (e.g. device trust
 *    `unverified`, DeviceCheck flags `null`), which the app already handles as a downgrade.
 * None of them ever reports success. isMock is false because nothing is simulated; createServerProviders()
 * refuses any Skipped* adapter outside staging, so beta/prod keep every real service mandatory.
 */
import type { AdAdapter, AttestationAdapter, AuthAdapter, BillingAdapter } from './types.ts';

export const SERVICE_SKIPPED = 'SERVICE_SKIPPED';

export class ServiceSkippedError extends Error {
  readonly code = SERVICE_SKIPPED;
  constructor(readonly service: string, what: string) {
    super(`[STAGING] ${service} is not connected in this staging environment (${what}); it goes live in Phase 6B`);
    this.name = 'ServiceSkippedError';
  }
}

export const isServiceSkipped = (e: unknown): e is ServiceSkippedError => e instanceof ServiceSkippedError;

export const SKIPPED_PREFIX = 'Skipped';
export const isSkippedAdapter = (name: string): boolean => name.startsWith(SKIPPED_PREFIX);

/** Per-platform attestation: iOS (App Attest / DeviceCheck) and Android (Play Integrity) are connected separately. */
export function skippedAttestation(service: string): AttestationAdapter {
  return {
    name: `${SKIPPED_PREFIX}AttestationAdapter`,
    isMock: false,
    // Honest downgrade, never a pass: the device is simply not verified (free quota still keyed by the device;
    // attested-only gates such as first publish and referrals stay closed). The app already tolerates this.
    verifyAttestation: () => Promise.resolve({ trust: 'unverified' as const, reason: `service_skipped:${service}` }),
    verifyAssertion: () => Promise.resolve({ trust: 'unverified' as const, reason: 'service_skipped' }),
    queryDeviceFlags: () => Promise.resolve(null),
    updateDeviceFlags: () => Promise.resolve(false),
  };
}

export function skippedBilling(): BillingAdapter {
  return {
    name: `${SKIPPED_PREFIX}BillingAdapter`,
    isMock: false,
    verifyWebhook: () => Promise.reject(new ServiceSkippedError('revenuecat', 'purchase webhook')),
    fetchActiveEntitlement: () => Promise.reject(new ServiceSkippedError('revenuecat', 'entitlement lookup')),
  };
}

export function skippedAds(): AdAdapter {
  return {
    name: `${SKIPPED_PREFIX}AdAdapter`,
    isMock: false,
    verifySsv: () => Promise.reject(new ServiceSkippedError('admob', 'rewarded-ad verification')),
  };
}

/** Sign in with Apple is not connected, so no Apple-linked account can exist to revoke: logged, not faked. */
export function skippedAppleAuth(): AuthAdapter {
  return {
    name: `${SKIPPED_PREFIX}AppleAuthAdapter`,
    isMock: false,
    revokeAppleToken: (userId) => {
      console.log('[STAGING] apple sign-in skipped: no Apple token to revoke', JSON.stringify({ userId }));
      return Promise.resolve();
    },
  };
}
