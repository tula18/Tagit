/**
 * POST /upload-url  (spec §6.2 hardened presigned upload)
 * body: { scan_id, slot: 'front'|'detail'|'label', content_length, sha256_hex }
 *   → { key, upload: { url, method: 'PUT', headers }, expires_in }
 *  1. Supabase JWT (guest sessions included) + device assertion soft-check (downgrades trust, never blocks)
 *     + rl_hit('upload:u:'||uid, 3600, 45)
 *  2. content_length ≤ 614400 (600 KB); max 3 URLs per scan_id (exact, grant_upload_url RPC)
 *  3. StorageAdapter.createSignedUpload locks exact content-type image/webp + content-length
 *     (R2 presigned PUT in beta/prod, local Supabase Storage + bucket limits in dev).
 * sha256_hex is stored with the grant and re-checked against the object by /scan-identify.
 */
import { type AttestKeyStore, checkDeviceAssertion } from '../_shared/deviceAssertion.ts';
import { type AuthLookup, postHandler } from '../_shared/fn.ts';
import type { ServerEnv } from '../_shared/env.ts';
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_URLS_PER_SCAN,
  SCAN_SLOTS,
  type ScanSlot,
  UPLOAD_CONTENT_TYPE,
  isUuid,
  tempScanKey,
} from '../_shared/providers/storageKeys.ts';
import type { ServerProviders } from '../_shared/providers/types.ts';

export interface UploadDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  grantUpload: (userId: string, scanId: string, slot: ScanSlot, max: number, sha256Hex: string) => Promise<boolean>;
  attestKeys: AttestKeyStore;
}

export function createUploadUrlHandler(deps: UploadDeps) {
  return postHandler(deps.resolve, async ({ req, providers, raw, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHENTICATED', 'sign in first');

    const { scan_id: scanId, slot, content_length: len, sha256_hex: sha } = body;
    if (!isUuid(scanId)) return fail(400, 'INVALID_SCAN_ID', 'scan_id must be a UUID');
    if (!(SCAN_SLOTS as readonly unknown[]).includes(slot)) return fail(400, 'INVALID_SLOT', 'slot must be front, detail or label');
    if (typeof len !== 'number' || !Number.isInteger(len) || len < 1) return fail(400, 'INVALID_LENGTH', 'content_length must be a positive integer');
    if (len > MAX_UPLOAD_BYTES) return fail(413, 'TOO_LARGE', `content_length must be <= ${MAX_UPLOAD_BYTES}`);
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) return fail(400, 'INVALID_SHA256', 'sha256_hex must be 64 lowercase hex chars');

    if (!(await deps.rateLimit(`upload:u:${user.id}`, 3600, 45))) return fail(429, 'RATE_LIMITED', 'too many uploads');

    const device = await checkDeviceAssertion(req, raw, providers.attestation, deps.attestKeys);
    if (device.trust !== 'attested') {
      providers.telemetry.event('upload_assertion_degraded', { trust: device.trust, reason: device.reason ?? null, platform: device.platform });
    }

    if (!(await deps.grantUpload(user.id, scanId, slot as ScanSlot, MAX_UPLOAD_URLS_PER_SCAN, sha))) {
      return fail(409, 'UPLOAD_LIMIT', `max ${MAX_UPLOAD_URLS_PER_SCAN} upload URLs per scan`);
    }

    const key = tempScanKey(user.id, scanId, slot as ScanSlot);
    const signed = await providers.storage.createSignedUpload(key, UPLOAD_CONTENT_TYPE, len);
    return reply({
      key,
      upload: { url: signed.url, method: signed.method, headers: signed.headers },
      expires_in: signed.expiresInSeconds,
    });
  });
}
