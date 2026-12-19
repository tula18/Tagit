/**
 * Builds apps/web-static/dist for Cloudflare Pages (deployed in Phase 7): copies public/ and fills the
 * owner-specific placeholders from env. Fails if any placeholder would ship unfilled.
 *   APPLE_TEAM_ID, ANDROID_SHA256_CERT_FINGERPRINTS (comma-separated), ADMOB_PUBLISHER_ID (pub-…),
 *   EXPO_PUBLIC_SUPPORT_EMAIL, APP_STORE_URL, PLAY_STORE_URL. None of these are secrets.
 *   `node build.mjs --check` only lists the placeholders and which env vars are missing.
 */
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const src = join(root, 'public');
const out = join(root, 'dist');
const env = process.env;

export const VALUES = {
  __APPLE_TEAM_ID__: env.APPLE_TEAM_ID,
  __ADMOB_PUBLISHER_ID__: env.ADMOB_PUBLISHER_ID,
  __SUPPORT_EMAIL__: env.EXPO_PUBLIC_SUPPORT_EMAIL,
  __APP_STORE_URL__: env.APP_STORE_URL,
  __PLAY_STORE_URL__: env.PLAY_STORE_URL,
  __LAST_UPDATED__: env.LEGAL_LAST_UPDATED || new Date().toISOString().slice(0, 10),
};
const fingerprints = (env.ANDROID_SHA256_CERT_FINGERPRINTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const files = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

function fill(text) {
  let s = text.replace('"__ANDROID_SHA256_CERT_FINGERPRINTS__"', fingerprints.map((f) => JSON.stringify(f)).join(', ') || '"__ANDROID_SHA256_CERT_FINGERPRINTS__"');
  for (const [k, v] of Object.entries(VALUES)) if (v) s = s.split(k).join(v);
  return s;
}

const check = process.argv.includes('--check');
if (!check) {
  rmSync(out, { recursive: true, force: true });
  cpSync(src, out, { recursive: true });
}
const missing = new Set();
for (const f of files(check ? src : out)) {
  const text = readFileSync(f, 'utf8');
  const filled = fill(text);
  for (const m of filled.matchAll(/__[A-Z0-9_]+__/g)) missing.add(`${m[0]} (${relative(root, f)})`);
  if (!check) writeFileSync(f, filled);
}
if (missing.size) {
  console.error(`web-static: unfilled placeholders:\n  ${[...missing].join('\n  ')}`);
  process.exit(check ? 0 : 1);
}
console.log(check ? 'web-static: all placeholders have values' : `web-static: built ${relative(root, out)}`);
