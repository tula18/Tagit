import { createStorageGcHandler } from '../_shared/ops.ts';

Deno.serve(createStorageGcHandler());
