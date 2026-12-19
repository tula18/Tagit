import { createScanIdentifyHandler } from '../_shared/scan/handlers.ts';
import { scanDeps } from '../_shared/scan/wiring.ts';

Deno.serve(createScanIdentifyHandler(scanDeps()));
