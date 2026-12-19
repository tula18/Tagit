import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

import { getClientEnv } from '@/providers/config';

let client: SupabaseClient | null = null;

/** Single Supabase client (local stack in dev, Supabase Cloud in beta/prod — same code). */
export function getSupabase(): SupabaseClient {
  if (!client) {
    const env = getClientEnv();
    client = createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
    // Refresh tokens only while the app is in the foreground (Supabase RN guidance).
    AppState.addEventListener('change', (state) => {
      if (state === 'active') client?.auth.startAutoRefresh();
      else client?.auth.stopAutoRefresh();
    });
  }
  return client;
}
