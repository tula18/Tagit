import { createAccountDeleteHandler } from '../_shared/billing/handlers.ts';
import { billingDeps } from '../_shared/billing/wiring.ts';

Deno.serve(createAccountDeleteHandler(billingDeps()));
