import { createServiceStatusHandler } from '../_shared/ops.ts';
import { getProviders } from '../_shared/providers/index.ts';
import { supabaseAuthLookup } from '../_shared/supabaseAdmin.ts';

Deno.serve(createServiceStatusHandler(getProviders, supabaseAuthLookup));
