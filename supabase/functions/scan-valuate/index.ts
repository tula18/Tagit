import { createScanValuateHandler } from '../_shared/scan/handlers.ts';
import { scanDeps } from '../_shared/scan/wiring.ts';

Deno.serve(createScanValuateHandler(scanDeps()));
