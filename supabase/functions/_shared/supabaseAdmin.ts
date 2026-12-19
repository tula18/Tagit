/** Service-role Supabase client + JWT → user lookup (used by every function's index.ts; handlers stay injectable). */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { type AuthLookup, bearer } from './fn.ts';

let admin: SupabaseClient | null = null;

export function getAdmin(): SupabaseClient {
  admin ??= createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

export const supabaseAuthLookup: AuthLookup = async (req) => {
  const jwt = bearer(req);
  if (!jwt) return null;
  const { data, error } = await getAdmin().auth.getUser(jwt);
  if (error || !data.user) return null;
  return { id: data.user.id, isAnonymous: data.user.is_anonymous === true, email: data.user.email ?? null };
};

/** rl_hit(key, window, max) → true while under the limit (spec §9.1). */
export async function rlHit(key: string, windowS: number, max: number): Promise<boolean> {
  const { data, error } = await getAdmin().rpc('rl_hit', { p_key: key, p_window_s: windowS, p_max: max });
  if (error) throw error;
  return data === true;
}
