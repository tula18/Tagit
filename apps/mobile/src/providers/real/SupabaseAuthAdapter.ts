/**
 * Real AuthAdapter (beta/prod). Apple and Google use native ID tokens exchanged with Supabase
 * (`signInWithIdToken`); never exercised live before Phase 6 (needs Apple/Google credentials).
 * A guest is upgraded in place with `linkIdentity` (ID token), so their scans and quota stay with them;
 * if that Google / Apple account already belongs to another user, it signs in to that account instead.
 */
import { GoogleSignin, isSuccessResponse } from '@react-native-google-signin/google-signin';
import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

import { idTokenSignIn, sendMagicLink, signInAnonymously, signOut } from '@/lib/auth';

import type { AuthAdapter } from '../types';

interface GoogleIds {
  webClientId: string;
  iosClientId: string;
}

let googleConfigured = false;

export function createSupabaseAuthAdapter(): AuthAdapter {
  return {
    name: 'SupabaseAuthAdapter',
    isMock: false,
    signInAnonymously,
    sendMagicLink,
    async signInWithApple() {
      if (Platform.OS !== 'ios' || !(await AppleAuthentication.isAvailableAsync())) throw new Error('APPLE_SIGN_IN_UNAVAILABLE');
      // Apple receives sha256(nonce); Supabase verifies the raw nonce against the token.
      const rawNonce = randomUUID();
      const hashed = await digestStringAsync(CryptoDigestAlgorithm.SHA256, rawNonce);
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
        nonce: hashed,
      });
      if (!cred.identityToken) throw new Error('APPLE_NO_IDENTITY_TOKEN');
      await idTokenSignIn({ provider: 'apple', token: cred.identityToken, nonce: rawNonce });
    },
    async signInWithGoogle() {
      const ids = (Constants.expoConfig?.extra?.googleOAuth ?? { webClientId: '', iosClientId: '' }) as GoogleIds;
      if (!ids.webClientId) throw new Error('GOOGLE_OAUTH_NOT_CONFIGURED');
      if (!googleConfigured) {
        GoogleSignin.configure({ webClientId: ids.webClientId, ...(ids.iosClientId ? { iosClientId: ids.iosClientId } : {}) });
        googleConfigured = true;
      }
      await GoogleSignin.hasPlayServices();
      const res = await GoogleSignin.signIn();
      if (!isSuccessResponse(res)) throw new Error('GOOGLE_SIGN_IN_CANCELLED');
      if (!res.data.idToken) throw new Error('GOOGLE_NO_ID_TOKEN');
      await idTokenSignIn({ provider: 'google', token: res.data.idToken });
    },
    signOut,
  };
}
