/**
 * `pnpm staging:setup` — one-time (idempotent) Phase 6A cloud setup for APP_ENV=staging ONLY:
 *  1. Supabase Cloud Storage buckets stg-temp-scans / stg-users (private) and stg-public-listings (public),
 *     600 KB image/webp only (the same lock R2 enforces in beta/prod).
 *  2. STAGING_CRON_SECRET: generated into .env.staging when missing, stored in Supabase Vault.
 *  3. Hourly pg_cron job → /functions/v1/storage-gc: deletes stg-temp-scans objects older than 24h,
 *     the staging stand-in for the R2 24h lifecycle rule on temp-scans/.
 * Refuses to run unless APP_ENV=staging. Never prints secret values.
 */
import postgres from 'postgres';

import { env } from './lib.ts';

const ENV_FILE = Deno.args[0] ?? '.env.staging';
const SUPABASE_URL = env('SUPABASE_URL').replace(/\/$/, '');
const SERVICE = env('SUPABASE_SERVICE_ROLE_KEY');
const DB_URL = env('SUPABASE_DB_URL');
const MAX = 614_400;

function die(msg: string): never {
  console.error(`staging:setup: ${msg}`);
  Deno.exit(1);
}

if (env('APP_ENV') !== 'staging') die(`APP_ENV must be staging in ${ENV_FILE} (got "${env('APP_ENV')}"); beta/prod use Cloudflare R2`);
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE, SUPABASE_DB_URL: DB_URL })) if (!v) die(`${k} is not set in ${ENV_FILE}`);
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL)) die('SUPABASE_URL must be your cloud project URL (https://<ref>.supabase.co)');

// 1. Buckets (create, or update the limits if they already exist).
const storage = (path: string, method: string, body: unknown) =>
  fetch(`${SUPABASE_URL}/storage/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${SERVICE}`, apikey: SERVICE, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
for (const [id, isPublic] of [['stg-temp-scans', false], ['stg-users', false], ['stg-public-listings', true]] as const) {
  const spec = { id, name: id, public: isPublic, file_size_limit: MAX, allowed_mime_types: ['image/webp'] };
  let res = await storage('/bucket', 'POST', spec);
  let action = 'created';
  if (!res.ok) {
    await res.body?.cancel();
    res = await storage(`/bucket/${id}`, 'PUT', spec);
    action = 'updated';
  }
  if (!res.ok) die(`bucket ${id}: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  await res.body?.cancel();
  console.log(`  ✔ bucket ${id} ${action} (${isPublic ? 'public' : 'private'}, ≤600 KB, image/webp)`);
}

// 2. Cron secret (generated once, kept in .env.staging and Supabase Vault).
let cronSecret = env('STAGING_CRON_SECRET');
if (!cronSecret) {
  cronSecret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const text = await Deno.readTextFile(ENV_FILE);
  const next = /^STAGING_CRON_SECRET=.*$/m.test(text)
    ? text.replace(/^STAGING_CRON_SECRET=[^\S\n]*(#.*)?$/m, (_m: string, note?: string) =>
        note ? `${`STAGING_CRON_SECRET=${cronSecret}`.padEnd(43)} ${note}` : `STAGING_CRON_SECRET=${cronSecret}`)
    : `${text.replace(/\s*$/, '')}\nSTAGING_CRON_SECRET=${cronSecret}\n`;
  await Deno.writeTextFile(ENV_FILE, next);
  console.log(`  ✔ STAGING_CRON_SECRET generated into ${ENV_FILE} (push it with pnpm staging:secrets)`);
}

// 3. Vault secret + hourly pg_cron job → storage-gc.
const sql = postgres(DB_URL, { ssl: 'require', max: 1, onnotice: () => undefined });
try {
  await sql`create extension if not exists pg_net with schema extensions`;
  const [existing] = await sql`select id from vault.secrets where name = 'staging_cron_secret'`;
  if (existing) await sql`select vault.update_secret(${existing.id}::uuid, ${cronSecret})`;
  else await sql`select vault.create_secret(${cronSecret}, 'staging_cron_secret', 'x-cron-secret for storage-gc (APP_ENV=staging)')`;
  await sql`select cron.unschedule(jobid) from cron.job where jobname = 'stg-temp-scans-gc'`;
  const command = `select net.http_post(
    url := '${SUPABASE_URL}/functions/v1/storage-gc',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'staging_cron_secret'))
  )`;
  await sql`select cron.schedule('stg-temp-scans-gc', '17 * * * *', ${command})`;
  console.log('  ✔ vault secret staging_cron_secret stored');
  console.log('  ✔ pg_cron job stg-temp-scans-gc scheduled hourly (deletes temp scan photos older than 24h)');
} catch (e) {
  die(`database step failed: ${(e as Error).message}`);
} finally {
  await sql.end();
}
console.log('staging:setup done.');
