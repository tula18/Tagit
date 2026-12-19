/**
 * AdMobSsvAdapter (beta/prod): verifies Google's rewarded-ad server-side-verification callback with the
 * published ECDSA keys (https://www.gstatic.com/admob/reward/verifier-keys.json), cached for 24 h and
 * refetched once when a callback names an unknown key_id (Google rotates keys).
 */
import { type GoogleVerifierKey, parseSsvQuery, verifyEcdsaSsv } from '../../../billing/signatures.ts';
import type { AdAdapter } from '../../types.ts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export const GOOGLE_SSV_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
const KEY_TTL_MS = 24 * 3600_000;

export class AdMobSsvAdapter implements AdAdapter {
  readonly name = 'AdMobSsvAdapter';
  readonly isMock = false;
  private cache: { keys: GoogleVerifierKey[]; at: number } | null = null;

  constructor(private readonly opts: { fetch?: FetchLike; now?: () => number; keysUrl?: string } = {}) {}

  private async keys(force: boolean): Promise<GoogleVerifierKey[]> {
    const now = (this.opts.now ?? Date.now)();
    if (!force && this.cache && now - this.cache.at < KEY_TTL_MS) return this.cache.keys;
    const res = await (this.opts.fetch ?? fetch)(this.opts.keysUrl ?? GOOGLE_SSV_KEYS_URL);
    if (!res.ok) throw new Error(`verifier-keys HTTP ${res.status}`);
    const body = (await res.json()) as { keys?: GoogleVerifierKey[] };
    this.cache = { keys: body.keys ?? [], at: now };
    return this.cache.keys;
  }

  async verifySsv(rawQuery: string): Promise<boolean> {
    const q = parseSsvQuery(rawQuery);
    if (!q) return false;
    let keys = await this.keys(false);
    if (!keys.some((k) => String(k.keyId) === q.keyId)) keys = await this.keys(true);
    return verifyEcdsaSsv(q, keys);
  }
}
