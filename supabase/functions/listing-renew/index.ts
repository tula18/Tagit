import { createListingRenewHandler } from '../_shared/market/handlers.ts';
import { marketDeps } from '../_shared/market/wiring.ts';

Deno.serve(createListingRenewHandler(marketDeps()));
