#!/usr/bin/env node
// pnpm doctor — one-command re-verification of the local Tagit dev environment (Phase 0 gate).
// REQUIRED checks fail the run (exit 1). OPTIONAL checks only warn (mobile simulators, watchman, Expo CLI).
// Never needs any external account or Beta-only secret.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { IS_WIN, ROOT, parseEnvFile, resolveTool, run, supabaseCmd, supabaseStatusEnv } from './lib/env.mjs';

const results = [];
const add = (level, name, ok, detail) => results.push({ level, name, ok, detail });
const firstLine = (s) => (s || '').split(/\r?\n/)[0].trim();
const semverGte = (v, min) => {
  const a = v.replace(/^v/, '').split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};

async function probe(url, headers = {}) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(url, { headers, signal: ctrl.signal });
    clearTimeout(t);
    return { ok: res.status < 500, status: res.status };
  } catch (e) {
    return { ok: false, status: e.name === 'AbortError' ? 'timeout' : e.code ?? e.message };
  }
}

// ---------- Required toolchain ----------
add('REQ', 'Node.js >= 22.13', semverGte(process.versions.node, '22.13.0'), `v${process.versions.node}`);

const pnpm = run('pnpm', ['--version']);
add('REQ', 'pnpm', pnpm.ok, pnpm.ok ? pnpm.stdout : 'not found — npm install -g pnpm');

const git = run('git', ['--version']);
const inRepo = run('git', ['rev-parse', '--is-inside-work-tree']);
add('REQ', 'git', git.ok, git.ok ? firstLine(git.stdout) : 'not found');
add('REQ', 'git repository initialised', inRepo.ok && inRepo.stdout === 'true', inRepo.ok ? 'yes' : 'run `git init -b main`');
const ignored = run('git', ['check-ignore', '-q', '.env']);
add('REQ', '.env is git-ignored', ignored.ok, ignored.ok ? 'yes' : '.gitignore must list .env');

const dockerCli = run('docker', ['--version']);
add('REQ', 'docker CLI', dockerCli.ok, dockerCli.ok ? firstLine(dockerCli.stdout) : 'not found');
const dockerd = run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 20_000 });
add('REQ', 'Docker daemon running', dockerd.ok, dockerd.ok ? `server ${dockerd.stdout}` : 'start Docker Desktop');

const sbv = run(supabaseCmd(), ['--version']);
add('REQ', 'Supabase CLI', sbv.ok, sbv.ok ? firstLine(sbv.stdout) : 'run `pnpm install`');

const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
const wingetPkgs = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages') : '';
const wingetDeno = existsSync(wingetPkgs)
  ? readdirSync(wingetPkgs).filter((d) => d.startsWith('DenoLand.Deno_')).map((d) => join(wingetPkgs, d, 'deno.exe'))
  : [];
const denoTool = resolveTool('deno', [
  ...wingetDeno,
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'deno.exe'),
  join(home, '.deno', 'bin', IS_WIN ? 'deno.exe' : 'deno'),
]);
const deno = denoTool ? run(denoTool.cmd, ['--version']) : { ok: false };
add(
  'REQ',
  'Deno (Edge Function typechecks)',
  deno.ok,
  deno.ok
    ? `${firstLine(deno.stdout)}${denoTool.onPath ? '' : ' (installed; open a new terminal to get it on PATH)'}`
    : IS_WIN ? 'winget install DenoLand.Deno' : 'curl -fsSL https://deno.land/install.sh | sh',
);

// ---------- Local Supabase health ----------
const status = supabaseStatusEnv();
add('REQ', 'supabase status', status.ok, status.ok ? 'local stack running' : 'run `pnpm db:start`');
if (status.ok) {
  const api = status.vars.get('API_URL') ?? 'http://127.0.0.1:54321';
  const anon = status.vars.get('ANON_KEY') ?? status.vars.get('PUBLISHABLE_KEY') ?? '';
  const h = { apikey: anon, Authorization: `Bearer ${anon}` };
  const checks = [
    ['Postgres REST (PostgREST)', `${api}/rest/v1/`, h],
    ['Auth (GoTrue)', `${api}/auth/v1/health`, h],
    ['Storage', `${api}/storage/v1/bucket`, h],
    ['Edge Functions runtime', `${api}/functions/v1/__doctor_probe__`, h],
    ['Mail testing UI (Inbucket/Mailpit)', status.vars.get('INBUCKET_URL') ?? status.vars.get('MAILPIT_URL') ?? 'http://127.0.0.1:54324', {}],
  ];
  for (const [name, url, headers] of checks) {
    const r = await probe(url, headers);
    add('REQ', name, r.ok, `${url.replace(/\/__doctor_probe__$/, '/')} → ${r.status}`);
  }
}

// ---------- .env ----------
const envPath = join(ROOT, '.env');
const env = parseEnvFile(envPath);
add('REQ', '.env present', existsSync(envPath), existsSync(envPath) ? '.env' : 'run `pnpm env:bootstrap`');
if (env.size) {
  add('REQ', 'APP_ENV=dev', env.get('APP_ENV') === 'dev', `APP_ENV=${env.get('APP_ENV') ?? '(unset)'}`);
  add('REQ', 'EXPO_PUBLIC_APP_ENV matches APP_ENV', env.get('EXPO_PUBLIC_APP_ENV') === env.get('APP_ENV'), `EXPO_PUBLIC_APP_ENV=${env.get('EXPO_PUBLIC_APP_ENV') ?? '(unset)'}`);
  const provider = env.get('AI_VISION_PROVIDER') || 'mock';
  add('REQ', 'AI_VISION_PROVIDER=mock', provider === 'mock', `AI_VISION_PROVIDER=${provider}`);
  const devRequired = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_DB_URL', 'DEVICE_KEY_PEPPER', 'DEV_SSV_SIGNING_SECRET', 'DEV_RC_WEBHOOK_SECRET'];
  const missing = devRequired.filter((k) => !env.get(k));
  add('REQ', 'Dev-required values filled', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${devRequired.length}/${devRequired.length}`);
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/;
  add('REQ', 'Supabase URLs point at local stack', local.test(env.get('SUPABASE_URL') ?? '') && local.test(env.get('EXPO_PUBLIC_SUPABASE_URL') ?? ''), env.get('SUPABASE_URL') ?? '(unset)');
  if (status.ok) {
    const anon = status.vars.get('ANON_KEY') ?? status.vars.get('PUBLISHABLE_KEY');
    add('REQ', '.env anon key matches running stack', env.get('EXPO_PUBLIC_SUPABASE_ANON_KEY') === anon, env.get('EXPO_PUBLIC_SUPABASE_ANON_KEY') === anon ? 'yes' : 'stale — run `pnpm env:bootstrap`');
  }
  // Derived env files written by env:bootstrap (Expo reads apps/mobile/.env; Edge Runtime reads supabase/functions/.env).
  const mobileEnv = parseEnvFile(join(ROOT, 'apps', 'mobile', '.env'));
  const fnEnv = parseEnvFile(join(ROOT, 'supabase', 'functions', '.env'));
  const derivedOk =
    mobileEnv.get('EXPO_PUBLIC_SUPABASE_ANON_KEY') === env.get('EXPO_PUBLIC_SUPABASE_ANON_KEY') &&
    [...mobileEnv.keys()].every((k) => k.startsWith('EXPO_PUBLIC_')) &&
    fnEnv.get('APP_ENV') === env.get('APP_ENV') &&
    fnEnv.get('DEVICE_KEY_PEPPER') === env.get('DEVICE_KEY_PEPPER');
  add('REQ', 'apps/mobile/.env + supabase/functions/.env in sync', derivedOk, derivedOk ? 'yes' : 'run `pnpm env:bootstrap`');
  // Zero Beta secrets required in dev: they are never checked for presence. Just report if any are set.
  const betaSecretKeys = ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY', 'APPLE_PRIVATE_KEY_P8', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_PLAY_INTEGRITY_SA_JSON', 'SCRAPINGDOG_API_KEY', 'SEARCHAPI_API_KEY', 'SERPER_API_KEY', 'COMPSAPI_KEY', 'TRAWL_API_KEY', 'EBAY_CLIENT_SECRET', 'R2_SECRET_ACCESS_KEY', 'REVENUECAT_WEBHOOK_SECRET', 'REVENUECAT_REST_V2_KEY', 'EXPO_ACCESS_TOKEN'];
  const setBeta = betaSecretKeys.filter((k) => env.get(k));
  add('OPT', 'Beta-only secrets (not required in dev)', setBeta.length === 0, setBeta.length ? `set but unused in dev: ${setBeta.join(', ')}` : '0 required, 0 set');
}

// ---------- Optional: mobile toolchain ----------
const adb = run('adb', ['devices']);
add('OPT', 'Android SDK adb', adb.ok, adb.ok ? `${adb.stdout.split(/\r?\n/).slice(1).filter(Boolean).length} device(s) attached` : 'install Android Studio SDK platform-tools');
const avds = run('emulator', ['-list-avds']);
const avdList = avds.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('INFO'));
add('OPT', 'Android emulator AVDs', avds.ok && avdList.length > 0, avds.ok ? avdList.join(', ') || 'none — create one in Android Studio Device Manager' : 'emulator not on PATH');
add('OPT', 'Java JDK (Android builds)', run('java', ['-version']).ok, run('java', ['-version']).stderr.split(/\r?\n/)[0] || 'not found');
if (process.platform === 'darwin') {
  const simctl = run('xcrun', ['simctl', 'list', 'devices', 'available']);
  add('OPT', 'Xcode iOS Simulator', simctl.ok, simctl.ok ? 'available' : 'install Xcode');
  const wm = run('watchman', ['--version']);
  add('OPT', 'watchman', wm.ok, wm.ok ? wm.stdout : 'brew install watchman');
} else {
  add('OPT', 'Xcode iOS Simulator', true, `n/a on ${process.platform} (iOS via EAS in Phase 6/7 — see ASSUMPTIONS.md)`);
}
const expo = existsSync(join(ROOT, 'apps', 'mobile', 'package.json'))
  ? run('pnpm', ['--filter', './apps/mobile', 'exec', 'expo', '--version'], { timeout: 120_000 })
  : null;
add('OPT', 'Expo CLI', expo ? expo.ok : true, expo ? (expo.ok ? firstLine(expo.stdout) : 'run `pnpm install`') : 'installed with apps/mobile in Phase 1 (npx expo)');

// ---------- Report ----------
const pad = (s, n) => String(s).padEnd(n);
console.log(`\nTagit doctor — ${new Date().toISOString()}  (${process.platform}${IS_WIN ? ', Windows' : ''})\n`);
for (const r of results) {
  const mark = r.ok ? 'PASS' : r.level === 'REQ' ? 'FAIL' : 'WARN';
  console.log(`${pad(mark, 5)} ${pad(r.level === 'REQ' ? 'required' : 'optional', 9)} ${pad(r.name, 40)} ${r.detail ?? ''}`);
}
const failed = results.filter((r) => r.level === 'REQ' && !r.ok);
const warned = results.filter((r) => r.level === 'OPT' && !r.ok);
console.log(`\n${failed.length ? '✖' : '✔'} ${results.length - failed.length - warned.length} passed, ${failed.length} failed, ${warned.length} warnings`);
process.exit(failed.length ? 1 : 0);
