/**
 * Magic-link / OAuth callback parsing (pure, unit-tested). Supabase redirects to
 * `tagit://auth/callback` with one of:
 *   #access_token=…&refresh_token=…   (implicit flow)
 *   ?code=…                           (PKCE)
 *   ?token_hash=…&type=magiclink|email|email_change|signup  (OTP link)
 *   ?error=…&error_description=…
 */
export const AUTH_CALLBACK_URL = 'tagit://auth/callback';

export type AuthCallback =
  | { kind: 'session'; accessToken: string; refreshToken: string }
  | { kind: 'code'; code: string }
  | { kind: 'otp'; tokenHash: string; type: 'magiclink' | 'email' | 'email_change' | 'signup' }
  | { kind: 'error'; message: string }
  | null;

const OTP_TYPES = ['magiclink', 'email', 'email_change', 'signup'] as const;

function params(part: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of part.split('&')) {
    if (!pair) continue;
    const i = pair.indexOf('=');
    const k = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
    const v = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    out.set(k, v);
  }
  return out;
}

export function parseAuthCallback(url: string): AuthCallback {
  if (!/^(tagit|exp\+tagit):\/\/(\/)?auth\/callback/i.test(url)) return null;
  const hashAt = url.indexOf('#');
  const queryAt = url.indexOf('?');
  const query = queryAt < 0 ? '' : url.slice(queryAt + 1, hashAt > queryAt ? hashAt : undefined);
  const hash = hashAt < 0 ? '' : url.slice(hashAt + 1);
  const p = new Map([...params(query), ...params(hash)]);

  const error = p.get('error_description') ?? p.get('error');
  if (error) return { kind: 'error', message: error };
  const access = p.get('access_token');
  const refresh = p.get('refresh_token');
  if (access && refresh) return { kind: 'session', accessToken: access, refreshToken: refresh };
  const code = p.get('code');
  if (code) return { kind: 'code', code };
  const tokenHash = p.get('token_hash');
  const type = p.get('type') as (typeof OTP_TYPES)[number] | undefined;
  if (tokenHash && type && OTP_TYPES.includes(type)) return { kind: 'otp', tokenHash, type };
  return null;
}

export const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

// ---------------------------------------------------------------------------------------------
// Native ID-token sign-in (Google / Apple) that upgrades a guest in place (spec §6)
// ---------------------------------------------------------------------------------------------

export interface IdTokenCredentials {
  provider: 'google' | 'apple';
  token: string;
  nonce?: string;
}
type AuthResult = { error: { code?: string; message: string } | null };
export interface IdTokenAuthClient {
  linkIdentity(c: IdTokenCredentials): Promise<AuthResult>;
  signInWithIdToken(c: IdTokenCredentials): Promise<AuthResult>;
  refreshSession(): Promise<AuthResult>;
}
/** Link failures that mean "sign in normally instead": the account already exists, or linking is off. */
const LINK_FALLBACK = new Set(['identity_already_exists', 'manual_linking_disabled']);

/**
 * Guest → links the Google / Apple identity to the anonymous user, so their scans and quota stay with
 * them (same as the email magic link). If that Google / Apple account already belongs to another
 * Tagit user, signs in to that account instead (the guest's scans stay with the guest).
 */
export async function signInOrLinkIdToken(auth: IdTokenAuthClient, isGuest: boolean, creds: IdTokenCredentials): Promise<'linked' | 'signed_in'> {
  if (isGuest) {
    const { error } = await auth.linkIdentity(creds);
    if (!error) {
      await auth.refreshSession(); // new JWT without is_anonymous
      return 'linked';
    }
    if (!LINK_FALLBACK.has(error.code ?? '')) throw new Error(error.message);
  }
  const { error } = await auth.signInWithIdToken(creds);
  if (error) throw new Error(error.message);
  return 'signed_in';
}
