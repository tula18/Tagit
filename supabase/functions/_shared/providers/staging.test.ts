/** APP_ENV=staging (Phase 6A): live where connected, SKIPPED otherwise, never mocked, never in beta/prod. */
import { assert, assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import { ENV_ERROR, EnvSafetyError } from '@tagit/shared/env.ts';
import { SERVER_REQUIRED } from '@tagit/shared/env/requiredSecrets.ts';

import { loadServerEnv } from '../env.ts';
import { postHandler } from '../fn.ts';
import { createServiceStatusHandler, createStorageGcHandler } from '../ops.ts';
import { assertNoTesterPassOutsideStaging, isStagingTester } from '../stagingTester.ts';
import { assertNoStagingAdapters, describeProviders, getProviders } from './index.ts';
import { createRealServerProviders } from './real/index.ts';
import { ExpoPushAdapter } from './real/expoPush.ts';
import { SupabaseStorageAdapter } from './real/supabaseStorage.ts';
import { ServiceSkippedError, skippedAds, skippedBilling } from './skipped.ts';
import { createStagingServerProviders, formatStagingReport, stagingReport } from './staging.ts';
import { splitKey } from '../providers/supabaseStorageApi.ts';
import { STAGING_BUCKETS } from './supabaseStorageApi.ts';

const CORE = { APP_ENV: 'staging', SUPABASE_URL: 'https://ref.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srk', DEVICE_KEY_PEPPER: 'pep', AI_VISION_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' };
const ZERO_CARD = { ...CORE, SERPER_API_KEY: 's', EBAY_CLIENT_ID: 'e', EBAY_CLIENT_SECRET: 'es', SCRAPINGDOG_API_KEY: 'sd' };
const envOf = (vars: Record<string, string>) => loadServerEnv((k) => vars[k]);

Deno.test('staging boots with only the zero-card core: real adapters, zero mocks', () => {
  const { providers } = getProviders((k) => (CORE as Record<string, string>)[k]);
  const a = describeProviders(providers);
  assertEquals(Object.values(a).some((x) => x.isMock), false);
  assertEquals(a.vision!.name, 'AnthropicVisionAdapter');
  assertEquals(a.storage!.name, 'SupabaseStorageAdapter');
  assertEquals(a.comps!.name, 'VendorCompsAdapter');
  assertEquals(a.billing!.name, 'SkippedBillingAdapter');
  assertEquals(a.ads!.name, 'SkippedAdAdapter');
  assertEquals(a.attestation!.name, 'SkippedAttestationAdapter');
  assertEquals(a.push!.name, 'ExpoPushAdapter');
});

Deno.test('staging still requires the core and the selected AI key, and forbids mocks', () => {
  const err = assertThrows(() => getProviders((k) => ({ APP_ENV: 'staging', AI_VISION_PROVIDER: 'anthropic' } as Record<string, string>)[k]), EnvSafetyError);
  assertEquals(err.code, ENV_ERROR.MISSING_SECRETS);
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DEVICE_KEY_PEPPER', 'ANTHROPIC_API_KEY']) assert(err.details.includes(k), k);
  const mock = assertThrows(() => getProviders((k) => ({ ...CORE, AI_VISION_PROVIDER: 'mock' } as Record<string, string>)[k]), EnvSafetyError);
  assertEquals(mock.code, ENV_ERROR.DEV_MOCKS_FORBIDDEN);
});

Deno.test('startup report lists LIVE and SKIPPED services', () => {
  const r = stagingReport(envOf(ZERO_CARD));
  assertEquals(r.live, ['supabase', 'supabase-storage', 'anthropic', 'serper', 'ebay', 'scrapingdog', 'expo-push']);
  assertEquals(r.skipped, ['r2 (using Supabase Storage)', 'searchapi', 'comps-sold (active listings only)', 'apple', 'play-integrity', 'revenuecat', 'admob']);
  assertStringIncludes(formatStagingReport(r), '[STAGING] Live: supabase, supabase-storage, anthropic');
  assertStringIncludes(formatStagingReport(r), '| Skipped: r2 (using Supabase Storage)');
});

Deno.test('connected card services go live in staging (no code change)', () => {
  const r = stagingReport(envOf({ ...ZERO_CARD, COMPSAPI_KEY: 'c', REVENUECAT_WEBHOOK_SECRET: 'w', REVENUECAT_REST_V2_KEY: 'r', REVENUECAT_PROJECT_ID: 'p', ADMOB_PUBLISHER_ID: 'pub-1' }));
  for (const s of ['comps-sold', 'revenuecat', 'admob']) assert(r.live.includes(s), s);
  const p = createStagingServerProviders(envOf({ ...CORE, ANDROID_PACKAGE_NAME: 'app.tagit.mobile', GOOGLE_PLAY_INTEGRITY_SA_JSON: 'e30=' }));
  assertEquals(p.attestation.name, 'StagingAttestation(ios=skipped,android=live)');
});

Deno.test('skipped services refuse honestly — never a fake success', async () => {
  const p = createStagingServerProviders(envOf(CORE));
  await assertRejects(() => p.billing.verifyWebhook(new Uint8Array(), 't=1,v1=x', 0), ServiceSkippedError);
  await assertRejects(() => p.billing.fetchActiveEntitlement('u'), ServiceSkippedError);
  await assertRejects(() => p.ads.verifySsv('a=1&signature=x'), ServiceSkippedError);
  assertEquals((await p.attestation.verifyAttestation({ platform: 'android', token: 't', challenge: 'c' })).trust, 'unverified');
  assertEquals((await p.attestation.verifyAssertion({ platform: 'ios', token: 't', requestHash: 'h' })).trust, 'unverified');
  assertEquals(await p.attestation.queryDeviceFlags('t'), null);
  assertEquals(await p.attestation.updateDeviceFlags('t', { freeTrialConsumed: true, abuseFlag: false }), false);
});

Deno.test('a skipped service answers 503 SERVICE_SKIPPED through postHandler', async () => {
  const env = envOf(CORE);
  const providers = createStagingServerProviders(env);
  const h = postHandler(() => ({ env, providers }), () => providers.billing.verifyWebhook(new Uint8Array(), null, 0).then(() => new Response('never')));
  const res = await h(new Request('http://x/revenuecat-webhook', { method: 'POST', body: '{}' }));
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body.error.code, 'SERVICE_SKIPPED');
  assertEquals(body.service, 'revenuecat');
  assertEquals(res.headers.get('x-tagit-app-env'), 'staging');
});

Deno.test('beta/prod refuse every staging-only adapter (R2 and store services stay mandatory)', () => {
  const full: Record<string, string> = {};
  for (const r of SERVER_REQUIRED) full[typeof r === 'string' ? r : r[0]!] = 'placeholder';
  const env = loadServerEnv((k) => ({ ...full, APP_ENV: 'beta', AI_VISION_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' } as Record<string, string>)[k]);
  const real = createRealServerProviders(env);
  assertEquals(real.storage.name, 'R2StorageAdapter');
  assertNoStagingAdapters('beta', real);
  for (const swap of [
    { storage: new SupabaseStorageAdapter({ internalUrl: 'x', publicUrl: 'x', serviceRoleKey: 'x' }) },
    { billing: skippedBilling() },
    { ads: skippedAds() },
  ]) {
    for (const appEnv of ['beta', 'prod']) {
      const e = assertThrows(() => assertNoStagingAdapters(appEnv, { ...real, ...swap }));
      assertStringIncludes(String(e), 'STAGING_ADAPTER_OUTSIDE_STAGING');
    }
  }
});

Deno.test('staging storage uses stg-* buckets', () => {
  assertEquals(splitKey('temp-scans/u/s/front.webp', STAGING_BUCKETS), { bucket: 'stg-temp-scans', path: 'u/s/front.webp' });
  assertEquals(splitKey('public-listings/l/0.webp', STAGING_BUCKETS).bucket, 'stg-public-listings');
});

Deno.test('storage-gc: staging only, needs the cron secret, deletes temp scans older than 24h', async () => {
  const env = envOf({ ...CORE, STAGING_CRON_SECRET: 'cron-s3cret' });
  const providers = createStagingServerProviders(env);
  let cutoff = 0;
  (providers.storage as SupabaseStorageAdapter).deleteTempOlderThan = (c: number) => ((cutoff = c), Promise.resolve(3));
  const h = createStorageGcHandler(() => ({ env, providers }), () => 100 * 3_600_000);
  assertEquals((await h(new Request('http://x', { method: 'POST' }))).status, 401);
  assertEquals((await h(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': 'wrong' } }))).status, 401);
  const ok = await h(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': 'cron-s3cret' } }));
  assertEquals(await ok.json(), { ok: true, removed: 3 });
  assertEquals(cutoff, 76 * 3_600_000);
  const dev = loadServerEnv((k) => ({ APP_ENV: 'dev' } as Record<string, string>)[k]);
  const devRes = await createStorageGcHandler(() => ({ env: dev, providers }))(new Request('http://x', { method: 'POST' }));
  assertEquals(devRes.status, 404);
});

Deno.test('service-status: open in staging with the LIVE/SKIPPED report; hidden in beta without the verify token', async () => {
  const env = envOf(ZERO_CARD);
  const providers = createStagingServerProviders(env);
  const res = await createServiceStatusHandler(() => ({ env, providers }))(new Request('http://x'));
  const body = await res.json();
  assertEquals(body.app_env, 'staging');
  assertEquals(body.adapters.storage.name, 'SupabaseStorageAdapter');
  assert(body.services.skipped.includes('revenuecat'));
  assert(!JSON.stringify(body).includes('srk'), 'never leaks secret values');
  const beta = { ...env, appEnv: 'beta' as const, get: (k: string) => (k === 'VERIFY_LIVE_TOKEN' ? 'vt' : env.get(k)) };
  const hb = createServiceStatusHandler(() => ({ env: beta, providers }));
  assertEquals((await hb(new Request('http://x'))).status, 404);
  assertEquals((await hb(new Request('http://x', { headers: { 'x-verify-token': 'vt' } }))).status, 200);
});

Deno.test('staging tester pass: only listed, signed-in emails in staging; beta/prod refuse to start with a list', async () => {
  const list = (k: string) => (k === 'STAGING_TESTER_EMAILS' ? ' Owner@Example.com , other@x.io' : undefined);
  const owner = { id: 'u1', isAnonymous: false, email: 'owner@example.com' };
  assert(isStagingTester('staging', list, owner));
  assert(!isStagingTester('staging', list, { ...owner, email: 'someone@else.com' }));
  assert(!isStagingTester('staging', list, { ...owner, isAnonymous: true }), 'guests never');
  assert(!isStagingTester('staging', list, null));
  for (const appEnv of ['dev', 'beta', 'prod']) assert(!isStagingTester(appEnv, list, owner), `${appEnv}: never`);
  assertThrows(() => assertNoTesterPassOutsideStaging('beta', list), Error, 'STAGING_TESTER_OUTSIDE_STAGING');
  assertThrows(() => assertNoTesterPassOutsideStaging('prod', list), Error, 'STAGING_TESTER_OUTSIDE_STAGING');
  assertNoTesterPassOutsideStaging('prod', () => undefined);
  assertNoTesterPassOutsideStaging('staging', list);
  // service-status reports the pass for the signed-in caller (staging only).
  const env = { ...envOf(ZERO_CARD), get: (k: string) => list(k) ?? envOf(ZERO_CARD).get(k) };
  const providers = createStagingServerProviders(envOf(ZERO_CARD));
  const body = await (await createServiceStatusHandler(() => ({ env, providers }), () => Promise.resolve(owner))(new Request('http://x'))).json();
  assertEquals(body.tester, true);
});

Deno.test('ExpoPushAdapter posts valid tokens to the Expo push API in chunks of 100', async () => {
  const bodies: unknown[][] = [];
  let auth: string | null = null;
  const push = new ExpoPushAdapter({
    accessToken: 'tok',
    fetch: (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      auth = new Headers(init?.headers).get('authorization');
      return Promise.resolve(Response.json({ data: [{ status: 'ok' }] }));
    },
  });
  const tokens = Array.from({ length: 150 }, (_, i) => `ExponentPushToken[t${i}]`);
  await push.send([...tokens, 'garbage', tokens[0]!], { title: 'Hi', body: 'msg', data: { thread: '1' } });
  assertEquals(bodies.map((b) => b.length), [100, 50]);
  assertEquals(auth, 'Bearer tok');
  assertEquals((bodies[0]![0] as { title: string }).title, 'Hi');
});
