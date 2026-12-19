/**
 * POST /attestation-register  (spec §9.1)
 * body: { nonce, platform, stable_id, token|null, key_id|null, device_check_token|null } → { trust }
 *  1. consume the caller's 'attest' nonce (single use, 10 min, bound to the user)
 *  2. verify the attestation through AttestationAdapter (mock in dev; App Attest / Play Integrity otherwise)
 *  3. device_key = sha256(DEVICE_KEY_PEPPER || platform || stable_id) — server-side only, never returned
 *  4. iOS: read the DeviceCheck bits (bit1 ABUSE → flagged, bit0 → free_consumed_bit)
 *  5. atomically upsert device_quotas / user_devices / app_attest_keys (register_device RPC)
 * Soft degradation: a missing or failed attestation still registers (trust unverified/failed) → 200.
 */
import { deviceKey } from '../_shared/crypto.ts';
import { type AuthLookup, postHandler } from '../_shared/fn.ts';
import type { ServerEnv } from '../_shared/env.ts';
import type { DeviceTrust, ServerProviders } from '../_shared/providers/types.ts';

export type RegisteredTrust = DeviceTrust | 'flagged';

export interface RegisterDeviceRow {
  device_key: string;
  platform: 'ios' | 'android';
  trust: RegisteredTrust;
  user_id: string;
  key_id: string | null;
  public_key_pem: string | null;
  receipt: Uint8Array | null;
  free_consumed_bit: boolean | null;
}

export interface RegisterDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  consumeNonce: (nonce: string, purpose: 'attest', userId: string) => Promise<boolean>;
  registerDevice: (row: RegisterDeviceRow) => Promise<RegisteredTrust>;
}

const STABLE_ID = /^[A-Za-z0-9._:-]{4,128}$/;
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

export function createRegisterHandler(deps: RegisterDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHENTICATED', 'sign in first');

    const nonce = str(body.nonce, 128);
    const platform = body.platform;
    const stableId = typeof body.stable_id === 'string' && STABLE_ID.test(body.stable_id) ? body.stable_id : null;
    if (!nonce || (platform !== 'ios' && platform !== 'android') || !stableId) {
      return fail(400, 'INVALID_BODY', 'nonce, platform (ios|android) and stable_id are required');
    }
    const token = str(body.token, 16_384);
    const keyId = str(body.key_id, 256);
    const dcToken = platform === 'ios' ? str(body.device_check_token, 8_192) : null;

    const pepper = env.get('DEVICE_KEY_PEPPER');
    if (!pepper) return fail(500, 'MISSING_REQUIRED_SECRETS', 'DEVICE_KEY_PEPPER is not set');

    if (!(await deps.rateLimit(`attest:u:${user.id}`, 3600, 10))) return fail(429, 'RATE_LIMITED', 'too many registrations');
    if (!(await deps.consumeNonce(nonce, 'attest', user.id))) return fail(400, 'INVALID_NONCE', 'nonce unknown, used or expired');

    const verdict = token
      ? await providers.attestation.verifyAttestation({ platform, token, keyId: keyId ?? undefined, challenge: nonce })
      : { trust: 'unverified' as const, reason: 'no_token' };

    let trust: RegisteredTrust = verdict.trust;
    let freeConsumed: boolean | null = null;
    if (dcToken) {
      const flags = await providers.attestation.queryDeviceFlags(dcToken);
      if (flags?.abuseFlag) trust = 'flagged';
      if (flags) freeConsumed = flags.freeTrialConsumed;
    }

    const attested = verdict.trust === 'attested' && 'publicKeyPem' in verdict && verdict.publicKeyPem;
    const finalTrust = await deps.registerDevice({
      device_key: await deviceKey(pepper, platform, stableId),
      platform,
      trust,
      user_id: user.id,
      key_id: attested ? keyId : null,
      public_key_pem: attested ? verdict.publicKeyPem! : null,
      receipt: attested && 'receipt' in verdict && verdict.receipt ? verdict.receipt : null,
      free_consumed_bit: freeConsumed,
    });
    providers.telemetry.event('device_registered', { platform, trust: finalTrust, reason: verdict.reason ?? null });
    return reply({ trust: finalTrust });
  });
}
