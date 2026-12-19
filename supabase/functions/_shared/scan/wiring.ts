/** Production wiring shared by the three scan functions' index.ts (service-role store, waitUntil). */
import { createFallbackVision } from '../providers/real/index.ts';
import { getProviders } from '../providers/index.ts';
import { getAdmin, rlHit, supabaseAuthLookup } from '../supabaseAdmin.ts';
import type { ScanDeps } from './handlers.ts';
import { SupabaseScanStore } from './store.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

export function scanDeps(): ScanDeps {
  const admin = getAdmin();
  return {
    resolve: () => getProviders(),
    auth: supabaseAuthLookup,
    store: new SupabaseScanStore(admin),
    rateLimit: rlHit,
    devSettings: async () => {
      // Local-only seed table; absent anywhere but the dev stack.
      const { data, error } = await admin.from('dev_settings').select('scenario, ai_hard_failure, market_region').eq('id', true).maybeSingle();
      return error || !data ? null : (data as { scenario: string; ai_hard_failure: boolean; market_region: 'IL' | 'US' });
    },
    fallbackVision: (env) => (env.appEnv === 'dev' && env.visionProvider === 'mock' ? null : createFallbackVision(env)),
    background: (p) => {
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime) EdgeRuntime.waitUntil(p);
      else void p;
    },
    attestKeys: {
      get: async (keyId) => {
        const { data, error } = await admin.from('app_attest_keys').select('public_key_pem, sign_count').eq('key_id', keyId).maybeSingle();
        if (error) throw error;
        return data ? { publicKeyPem: data.public_key_pem as string, signCount: Number(data.sign_count) } : null;
      },
      record: async (keyId, signCount) => {
        const { data, error } = await admin.rpc('record_assertion', { p_key_id: keyId, p_sign_count: signCount });
        if (error) throw error;
        return data === true;
      },
    },
  };
}
