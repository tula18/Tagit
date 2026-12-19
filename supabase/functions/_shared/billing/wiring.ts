/** Production wiring for the monetization / account functions' index.ts (service-role store). */
import { getProviders } from '../providers/index.ts';
import { getAdmin, rlHit, supabaseAuthLookup } from '../supabaseAdmin.ts';
import type { BillingDeps } from './handlers.ts';
import { SupabaseBillingStore } from './store.ts';

export function billingDeps(): BillingDeps {
  const admin = getAdmin();
  return {
    resolve: () => getProviders(),
    auth: supabaseAuthLookup,
    store: new SupabaseBillingStore(admin),
    rateLimit: rlHit,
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
