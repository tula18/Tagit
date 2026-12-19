/**
 * §3.4.2 rule 3, end to end: exports a real production JS bundle (EXPO_PUBLIC_APP_ENV=prod) and fails if
 * any dev-only code made it in — mock adapters, the Dev Menu, or dev-tools calls. Run: pnpm check:bundle
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FORBIDDEN = ['MockBillingAdapter', 'MockAdAdapter', 'MockAuthAdapter', 'MockAttestationAdapter', 'ConsoleTelemetryAdapter', 'simulate-ad-reward', 'billing-plan', 'mock-oauth', 'dev-settings', 'SkippedBillingAdapter', 'SkippedAdAdapter', 'staging-service-status'];
const REQUIRED = ['DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV', 'RevenueCatBillingAdapter', 'AdMobAdAdapter'];

const out = mkdtempSync(join(tmpdir(), 'tagit-prod-bundle-'));
const platform = process.argv[2] ?? 'android';
try {
  execFileSync('npx', ['expo', 'export', '--platform', platform, '--output-dir', out, '--clear'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, EXPO_PUBLIC_APP_ENV: 'prod', APP_ENV: 'prod', NODE_ENV: 'production' },
  });
  const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
  const js = files(out).filter((f) => /\.(hbc|js)$/.test(f)).map((f) => readFileSync(f).toString('latin1')).join('\n');
  const leaked = FORBIDDEN.filter((s) => js.includes(s));
  const absent = REQUIRED.filter((s) => !js.includes(s));
  if (leaked.length || absent.length) {
    console.error(`prod bundle check FAILED\n  dev-only strings present: ${leaked.join(', ') || '-'}\n  expected strings missing: ${absent.join(', ') || '-'}`);
    process.exit(1);
  }
  process.stdout.write(`prod bundle check OK (${platform}): no dev-only code; ${(js.length / 1e6).toFixed(1)} MB scanned\n`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
