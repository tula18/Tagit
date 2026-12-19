/**
 * POST /attestation-challenge → { nonce, expires_at }
 * Issues a single-use 10-minute server nonce (attestation_nonces) for:
 *   purpose 'attest'  — App Attest key attestation / Play Integrity registration (spec §9.1)
 *   purpose 'capture' — the camera capture_token used by EXIF provenance (spec §9.2)
 * Requires a Supabase session (anonymous guest sessions included).
 */
import { randomToken } from '../_shared/crypto.ts';
import { type AuthLookup, postHandler } from '../_shared/fn.ts';
import type { ServerEnv } from '../_shared/env.ts';
import type { ServerProviders } from '../_shared/providers/types.ts';

export const NONCE_TTL_MS = 10 * 60_000;
export const CHALLENGE_PURPOSES = ['attest', 'capture'] as const;
export type ChallengePurpose = (typeof CHALLENGE_PURPOSES)[number];

export interface ChallengeDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  insertNonce: (row: { nonce: string; purpose: ChallengePurpose; user_id: string; expires_at: string }) => Promise<void>;
  now?: () => number;
}

export function createChallengeHandler(deps: ChallengeDeps) {
  return postHandler(deps.resolve, async ({ req, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHENTICATED', 'sign in first');

    const purpose = body.purpose ?? 'attest';
    if (!(CHALLENGE_PURPOSES as readonly unknown[]).includes(purpose)) return fail(400, 'INVALID_PURPOSE', 'purpose must be attest or capture');

    if (!(await deps.rateLimit(`challenge:u:${user.id}`, 3600, 60))) return fail(429, 'RATE_LIMITED', 'too many challenges');

    const nonce = randomToken(32);
    const expiresAt = new Date((deps.now ?? Date.now)() + NONCE_TTL_MS).toISOString();
    await deps.insertNonce({ nonce, purpose: purpose as ChallengePurpose, user_id: user.id, expires_at: expiresAt });
    return reply({ nonce, expires_at: expiresAt });
  });
}
