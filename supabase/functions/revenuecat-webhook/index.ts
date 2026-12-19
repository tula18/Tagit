import { createRevenueCatWebhookHandler } from '../_shared/billing/handlers.ts';
import { billingDeps } from '../_shared/billing/wiring.ts';

Deno.serve(createRevenueCatWebhookHandler(billingDeps()));
