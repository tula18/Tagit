/**
 * Edge Function client. Every call:
 *  - sends the Supabase session JWT (+ anon apikey), creating a guest session first if there is none
 *    and replacing a session whose user no longer exists (deleted account / reset dev DB), once,
 *  - optionally attaches a device attestation assertion over the request body hash,
 *  - checks the server's `x-tagit-app-env` against the client's APP_ENV (§3.4.2 mismatch guard:
 *    fail fast in non-dev builds; logged in dev).
 */
import { APP_ENV_HEADER, type AppEnv, assertEnvMatch, resolveServerAppEnv } from '@tagit/shared/env';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

import { getClientEnv } from '@/providers/config';
import { getProviders } from '@/providers';

import { ensureSession } from './auth';
import { getSupabase } from './supabase';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra fields of the error body (e.g. `devices` on PRO_DEVICE_LIMIT). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Headers carrying the device identity + assertion (verified server-side; never a hard block). */
export const DEVICE_HEADERS = {
  platform: 'x-tagit-platform',
  stableId: 'x-tagit-device',
  assertion: 'x-tagit-assertion',
  keyId: 'x-tagit-key-id',
} as const;

/** Checks the server env header; returns the mismatch (if any) so callers/tests can see it. */
export function checkEnvHeader(clientEnv: AppEnv, header: string | null): string | null {
  if (!header) return null;
  try {
    assertEnvMatch(clientEnv, resolveServerAppEnv(header));
    return null;
  } catch (e) {
    if (clientEnv !== 'dev') throw e;
    return e instanceof Error ? e.message : String(e);
  }
}

export const ASSERTION_TIMEOUT_MS = 10_000;

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('ATTESTATION_TIMEOUT')), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e)),
    );
  });
}

export async function deviceHeaders(body: string): Promise<Record<string, string>> {
  const { attestation } = getProviders();
  const requestHash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, body);
  const stableId = await attestation.getStableLocalId();
  // Never a hard block: no assertion (unsupported device, emulator, integrity service not connected,
  // or a slow Play/Apple service) → the request goes without one and the server treats it as unverified.
  const assertion = await withTimeout(attestation.assert(requestHash), ASSERTION_TIMEOUT_MS).catch(() => null);
  return {
    [DEVICE_HEADERS.platform]: attestation.platform,
    [DEVICE_HEADERS.stableId]: stableId,
    ...(assertion ? { [DEVICE_HEADERS.assertion]: assertion.token } : {}),
    ...(assertion?.keyId ? { [DEVICE_HEADERS.keyId]: assertion.keyId } : {}),
  };
}

export async function callFunction<T>(name: string, body: unknown, opts: { attest?: boolean } = {}): Promise<T> {
  try {
    return await callOnce<T>(name, body, opts);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401 || !(await dropDeadSession())) throw e;
    return callOnce<T>(name, body, opts);
  }
}

/** True when the stored session's user is gone and was replaced by a fresh guest session. */
async function dropDeadSession(): Promise<boolean> {
  const auth = getSupabase().auth;
  const { error } = await auth.getUser();
  if (!error) return false;
  await auth.signOut({ scope: 'local' });
  await ensureSession();
  return true;
}

async function callOnce<T>(name: string, body: unknown, opts: { attest?: boolean }): Promise<T> {
  const env = getClientEnv();
  const session = await ensureSession().catch(() => null);
  const data = { session };
  const payload = JSON.stringify(body ?? {});
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    apikey: env.supabaseAnonKey,
    authorization: `Bearer ${data.session?.access_token ?? env.supabaseAnonKey}`,
    ...(opts.attest ? await deviceHeaders(payload) : {}),
  };
  const res = await fetch(`${env.supabaseUrl}/functions/v1/${name}`, { method: 'POST', headers, body: payload });
  const mismatch = checkEnvHeader(env.appEnv, res.headers.get(APP_ENV_HEADER));
  if (mismatch) getProviders().telemetry.captureException(new Error(mismatch), { fn: name });
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) {
    const { error, ...details } = json as Record<string, unknown> & { error?: { code?: string; message?: string } };
    throw new ApiError(res.status, error?.code ?? 'HTTP_ERROR', error?.message ?? `HTTP ${res.status}`, details);
  }
  return json;
}
