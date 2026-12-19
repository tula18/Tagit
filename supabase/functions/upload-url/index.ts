import { getProviders } from '../_shared/providers/index.ts';
import { getAdmin, rlHit, supabaseAuthLookup } from '../_shared/supabaseAdmin.ts';
import { createUploadUrlHandler } from './handler.ts';

Deno.serve(
  createUploadUrlHandler({
    resolve: () => getProviders(),
    auth: supabaseAuthLookup,
    rateLimit: rlHit,
    grantUpload: async (userId, scanId, slot, max, sha256Hex) => {
      const { data, error } = await getAdmin().rpc('grant_upload_url', {
        p_user_id: userId,
        p_scan_id: scanId,
        p_slot: slot,
        p_max: max,
        p_sha256: sha256Hex,
      });
      if (error) throw error;
      return data === true;
    },
    attestKeys: {
      get: async (keyId) => {
        const { data, error } = await getAdmin()
          .from('app_attest_keys')
          .select('public_key_pem, sign_count')
          .eq('key_id', keyId)
          .maybeSingle();
        if (error) throw error;
        return data ? { publicKeyPem: data.public_key_pem as string, signCount: Number(data.sign_count) } : null;
      },
      record: async (keyId, signCount) => {
        const { data, error } = await getAdmin().rpc('record_assertion', { p_key_id: keyId, p_sign_count: signCount });
        if (error) throw error;
        return data === true;
      },
    },
  }),
);
