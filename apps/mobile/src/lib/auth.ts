/**
 * Session helpers over Supabase Auth (zero SMS OTP — spec §1 locked decision):
 *  - Guest: Anonymous Sign-In (device-bound guest scan).
 *  - Email Magic Link: links an anonymous user (updateUser) or signs in (signInWithOtp). In dev the
 *    email lands in the local mail UI (Inbucket/Mailpit, http://127.0.0.1:54324).
 *  - Apple / Google: provider-specific, see providers/real/SupabaseAuthAdapter.ts and the dev mock.
 */
import type { Session } from '@supabase/supabase-js';

import { AUTH_CALLBACK_URL, type IdTokenCredentials, parseAuthCallback, signInOrLinkIdToken } from './authLink';
import { getSupabase } from './supabase';

export async function currentSession(): Promise<Session | null> {
  return (await getSupabase().auth.getSession()).data.session;
}

let pendingGuest: Promise<Session> | null = null;

/** Ensures there is a session (a guest one when nobody signed in yet). Concurrent callers share one sign-in. */
export async function ensureSession(): Promise<Session> {
  const existing = await currentSession();
  if (existing) return existing;
  pendingGuest ??= (async () => {
    const { data, error } = await getSupabase().auth.signInAnonymously();
    if (error || !data.session) throw error ?? new Error('anonymous sign-in failed');
    return data.session;
  })().finally(() => {
    pendingGuest = null;
  });
  return pendingGuest;
}

export async function signInAnonymously(): Promise<void> {
  await ensureSession();
}

/** Anonymous → links the email to the guest (keeps their scans); otherwise passwordless sign-in. */
export async function sendMagicLink(email: string): Promise<void> {
  const sb = getSupabase();
  const session = await currentSession();
  const target = email.trim().toLowerCase();
  if (session?.user.is_anonymous) {
    const { error } = await sb.auth.updateUser({ email: target }, { emailRedirectTo: AUTH_CALLBACK_URL });
    if (error) throw error;
    return;
  }
  const { error } = await sb.auth.signInWithOtp({ email: target, options: { emailRedirectTo: AUTH_CALLBACK_URL, shouldCreateUser: true } });
  if (error) throw error;
}

/** Completes a magic-link / OAuth deep link. Returns true when the URL was an auth callback. */
export async function handleAuthCallback(url: string): Promise<boolean> {
  const cb = parseAuthCallback(url);
  if (!cb) return false;
  const auth = getSupabase().auth;
  if (cb.kind === 'error') throw new Error(cb.message);
  if (cb.kind === 'session') {
    const { error } = await auth.setSession({ access_token: cb.accessToken, refresh_token: cb.refreshToken });
    if (error) throw error;
  } else if (cb.kind === 'code') {
    const { error } = await auth.exchangeCodeForSession(cb.code);
    if (error) throw error;
  } else {
    const { error } = await auth.verifyOtp({ token_hash: cb.tokenHash, type: cb.type });
    if (error) throw error;
  }
  return true;
}

export async function signOut(): Promise<void> {
  const { error } = await getSupabase().auth.signOut();
  if (error) throw error;
}

/** Google / Apple native ID token: upgrades a guest in place (keeps scans), else signs in. */
export async function idTokenSignIn(creds: IdTokenCredentials): Promise<'linked' | 'signed_in'> {
  const session = await currentSession();
  return signInOrLinkIdToken(getSupabase().auth, !!session?.user.is_anonymous, creds);
}
