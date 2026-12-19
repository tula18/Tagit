import { createPriceCheckHandler } from '../_shared/priceCheck/handlers.ts';
import { SupabasePriceCheckStore } from '../_shared/priceCheck/store.ts';
import { scanDeps } from '../_shared/scan/wiring.ts';
import { getAdmin } from '../_shared/supabaseAdmin.ts';

Deno.serve(createPriceCheckHandler({ ...scanDeps(), priceStore: new SupabasePriceCheckStore(getAdmin()) }));
