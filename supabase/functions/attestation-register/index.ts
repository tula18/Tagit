import { toHex } from '../_shared/crypto.ts';
import { getProviders } from '../_shared/providers/index.ts';
import { getAdmin, rlHit, supabaseAuthLookup } from '../_shared/supabaseAdmin.ts';
import { createRegisterHandler, type RegisteredTrust } from './handler.ts';

Deno.serve(
  createRegisterHandler({
    resolve: () => getProviders(),
    auth: supabaseAuthLookup,
    rateLimit: rlHit,
    consumeNonce: async (nonce, purpose, userId) => {
      const { data, error } = await getAdmin().rpc('consume_nonce_for', { p_nonce: nonce, p_purpose: purpose, p_user_id: userId });
      if (error) throw error;
      return data === true;
    },
    registerDevice: async (row) => {
      const { data, error } = await getAdmin().rpc('register_device', {
        p_device_key: row.device_key,
        p_platform: row.platform,
        p_trust: row.trust,
        p_user_id: row.user_id,
        p_key_id: row.key_id,
        p_public_key_pem: row.public_key_pem,
        // PostgREST takes bytea as a \x-prefixed hex string.
        p_receipt: row.receipt ? `\\x${toHex(row.receipt)}` : null,
        p_free_consumed_bit: row.free_consumed_bit,
      });
      if (error) throw error;
      return data as RegisteredTrust;
    },
  }),
);
