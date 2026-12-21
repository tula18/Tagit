#!/usr/bin/env node
// Phase 6A (APP_ENV=staging) cloud helpers. Reads .env.staging (git-ignored); never prints secret values.
//   node scripts/staging.mjs check    → which keys are filled (names only)
//   node scripts/staging.mjs db       → supabase db push (all migrations; never the local dev seed)
//   node scripts/staging.mjs functions→ deploy every Edge Function except dev-tools
//   node scripts/staging.mjs secrets  → supabase secrets set (server keys only; SUPABASE_* / EXPO_PUBLIC_* are excluded)
//   node scripts/staging.mjs deploy   → db + functions + secrets
//   node scripts/staging.mjs app      → start Metro for the dev client with the staging PUBLIC values (EXPO_PUBLIC_* +
//                                       the build-time IDs app.config reads); apps/mobile/.env (dev) is left untouched
// Needs a one-time `npx supabase login` (browser). Refuses to run unless APP_ENV=staging.
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { IS_WIN, parseEnvFile, ROOT, supabaseCmd } from './lib/env.mjs';

const FILE = join(ROOT, '.env.staging');
const vars = parseEnvFile(FILE);
const get = (k) => (vars.get(k) ?? '').trim();
const cmd = process.argv[2] ?? 'check';

function die(msg) {
  console.error(`staging: ${msg}`);
  process.exit(1);
}

if (!vars.size) die('.env.staging not found — copy .env.staging.example to .env.staging first');
if (get('APP_ENV') !== 'staging') die(`APP_ENV must be "staging" in .env.staging (got "${get('APP_ENV')}")`);
if (get('EXPO_PUBLIC_APP_ENV') && get('EXPO_PUBLIC_APP_ENV') !== 'staging') die('EXPO_PUBLIC_APP_ENV must match APP_ENV=staging');

const ref = (get('SUPABASE_URL').match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/) ?? [])[1];

// Never pushed as function secrets: Supabase injects SUPABASE_*; EXPO_PUBLIC_* are app build values;
// the rest are local tooling / static-site values.
const NOT_SERVER = [/^SUPABASE_/, /^EXPO_PUBLIC_/, /^EAS_PROJECT_ID$/, /^VERIFY_PHOTO$/, /^ANDROID_SHA256_CERT_FINGERPRINTS$/, /^APP_STORE_URL$/, /^PLAY_STORE_URL$/];

function sb(args, { inherit = true } = {}) {
  const r = spawnSync(supabaseCmd(), args, { cwd: ROOT, stdio: inherit ? 'inherit' : 'pipe', encoding: 'utf8', shell: IS_WIN });
  if (r.status !== 0) die(`supabase ${args[0]} ${args[1] ?? ''} failed (exit ${r.status})`);
  return r;
}

function check() {
  const filled = [...vars.keys()].filter((k) => get(k) !== '');
  const empty = [...vars.keys()].filter((k) => get(k) === '');
  console.log(`filled (${filled.length}): ${filled.join(', ')}`);
  console.log(`empty  (${empty.length}): ${empty.join(', ')}`);
  const core = ['SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_DB_URL', 'DEVICE_KEY_PEPPER', 'ANTHROPIC_API_KEY'];
  const missing = core.filter((k) => get(k) === '');
  console.log(missing.length ? `core still missing: ${missing.join(', ')}` : 'core keys: all set');
  if (get('SUPABASE_URL') && !ref) console.log('warning: SUPABASE_URL should look like https://<ref>.supabase.co');
}

function db() {
  if (!get('SUPABASE_DB_URL')) die('SUPABASE_DB_URL is not set');
  sb(['db', 'push', '--db-url', get('SUPABASE_DB_URL'), '--include-all', '--yes']);
}

function functions() {
  if (!ref) die('SUPABASE_URL must be https://<ref>.supabase.co');
  const dir = join(ROOT, 'supabase', 'functions');
  const names = readdirSync(dir).filter((n) => !n.startsWith('_') && n !== 'dev-tools' && statSync(join(dir, n)).isDirectory());
  for (const name of names) {
    const noJwt = ['revenuecat-webhook', 'admob-ssv', 'storage-gc'].includes(name);
    console.log(`→ deploy ${name}${noJwt ? ' (no JWT: signature / cron-secret checked)' : ''}`);
    // Explicit import map: the CLI stopped picking up supabase/functions/deno.json on its own (Dec 2026).
    sb(['functions', 'deploy', name, '--project-ref', ref, '--import-map', 'supabase/functions/deno.json', ...(noJwt ? ['--no-verify-jwt'] : []), '--yes']);
  }
}

function secrets() {
  if (!ref) die('SUPABASE_URL must be https://<ref>.supabase.co');
  const lines = [...vars.entries()].filter(([k, v]) => v.trim() !== '' && !NOT_SERVER.some((re) => re.test(k)));
  const dir = mkdtempSync(join(tmpdir(), 'tagit-secrets-'));
  const file = join(dir, 'secrets.env');
  try {
    writeFileSync(file, lines.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    console.log(`→ pushing ${lines.length} server secret(s): ${lines.map(([k]) => k).join(', ')}`);
    sb(['secrets', 'set', '--env-file', file, '--project-ref', ref, '--yes']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function app() {
  // Process env wins over apps/mobile/.env in Expo CLI, so dev and staging never overwrite each other.
  const pub = [...vars.entries()].filter(([k, v]) => v.trim() !== '' && (/^EXPO_PUBLIC_/.test(k) || ['GOOGLE_OAUTH_WEB_CLIENT_ID', 'GOOGLE_OAUTH_IOS_CLIENT_ID', 'EAS_PROJECT_ID', 'APPLE_BUNDLE_ID', 'ANDROID_PACKAGE_NAME'].includes(k)));
  console.log(`→ Metro (APP_ENV=staging) with: ${pub.map(([k]) => k).join(', ')}`);
  const r = spawnSync('npx', ['expo', 'start', '--dev-client', '--clear', ...process.argv.slice(3)], {
    cwd: join(ROOT, 'apps', 'mobile'),
    stdio: 'inherit',
    shell: IS_WIN,
    env: { ...process.env, ...Object.fromEntries(pub), APP_ENV: 'staging', EXPO_PUBLIC_APP_ENV: 'staging' },
  });
  process.exit(r.status ?? 0);
}

const commands = { check, db, functions, secrets, app, deploy: () => (db(), functions(), secrets()) };
if (!commands[cmd]) die(`unknown command "${cmd}" (check | db | functions | secrets | deploy | app)`);
commands[cmd]();
