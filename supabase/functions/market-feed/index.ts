import { createMarketFeedHandler } from '../_shared/market/handlers.ts';
import { marketDeps } from '../_shared/market/wiring.ts';

Deno.serve(createMarketFeedHandler(marketDeps()));
