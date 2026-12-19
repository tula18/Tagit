/**
 * Dev AuthAdapter: real local Supabase Auth for guest + magic link (mail in the local mail UI),
 * and mock Apple / Google buttons that go through the dev-tools function (no Apple/Google account).
 */
import { callFunction } from '@/lib/api';
import { sendMagicLink, signInAnonymously, signOut } from '@/lib/auth';
import { getSupabase } from '@/lib/supabase';

import type { AuthAdapter } from '../types';

type MockOAuthResult = { mode: 'linked' } | { mode: 'otp'; token_hash: string; email: string };

async function mockProvider(provider: 'apple' | 'google'): Promise<void> {
  const r = await callFunction<MockOAuthResult>('dev-tools', { action: 'mock-oauth', provider });
  const auth = getSupabase().auth;
  if (r.mode === 'linked') {
    // The guest became a permanent user server-side; refresh so the JWT drops is_anonymous.
    const { error } = await auth.refreshSession();
    if (error) throw error;
    return;
  }
  const { error } = await auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' });
  if (error) throw error;
}

export class MockAuthAdapter implements AuthAdapter {
  readonly name = 'MockAuthAdapter';
  readonly isMock = true;
  signInAnonymously = signInAnonymously;
  sendMagicLink = sendMagicLink;
  signInWithApple = () => mockProvider('apple');
  signInWithGoogle = () => mockProvider('google');
  signOut = signOut;
}
