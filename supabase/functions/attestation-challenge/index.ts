import { getProviders } from '../_shared/providers/index.ts';
import { getAdmin, rlHit, supabaseAuthLookup } from '../_shared/supabaseAdmin.ts';
import { createChallengeHandler } from './handler.ts';

Deno.serve(
  createChallengeHandler({
    resolve: () => getProviders(),
    auth: supabaseAuthLookup,
    rateLimit: rlHit,
    insertNonce: async (row) => {
      const { error } = await getAdmin().from('attestation_nonces').insert(row);
      if (error) throw error;
    },
  }),
);
