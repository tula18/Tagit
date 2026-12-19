import { assertEquals } from '@std/assert';

import { createDevToolsHandler, type DevSettings, type DevSettingsStore, parsePatch } from './handler.ts';

const defaults: DevSettings = {
  scenario: 'default',
  latency_ms: 250,
  ai_hard_failure: false,
  attestation_tier: 'strong',
  ad_no_fill: false,
  market_region: 'IL',
};

function memoryStore(): DevSettingsStore {
  let s = { ...defaults };
  return {
    get: () => Promise.resolve(s),
    update: (patch) => Promise.resolve((s = { ...s, ...patch })),
  };
}

const handler = (env: Record<string, string>) =>
  createDevToolsHandler({ env: (k) => env[k], store: memoryStore });

const DEV = { APP_ENV: 'dev', SUPABASE_URL: 'http://127.0.0.1:54321' };

Deno.test('dev-tools returns 404 for beta, prod and a missing/invalid APP_ENV', async () => {
  const envs: Record<string, string>[] = [{ APP_ENV: 'beta' }, { APP_ENV: 'prod' }, {}, { APP_ENV: 'staging' }];
  for (const env of envs) {
    const res = await handler(env)(new Request('http://x/dev-tools'));
    assertEquals(res.status, 404, JSON.stringify(env));
    await res.body?.cancel();
  }
});

Deno.test('dev-tools GET reports dev env, mock adapters and settings', async () => {
  const res = await handler(DEV)(new Request('http://x/dev-tools'));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('x-tagit-app-env'), 'dev');
  const body = await res.json();
  assertEquals(body.app_env, 'dev');
  assertEquals(body.adapters.vision, { name: 'MockVisionAdapter', isMock: true });
  assertEquals(body.settings, defaults);
});

Deno.test('dev-tools POST set applies a valid patch', async () => {
  const h = handler(DEV);
  const res = await h(
    new Request('http://x/dev-tools', {
      method: 'POST',
      body: JSON.stringify({ action: 'set', patch: { scenario: 'low_confidence', attestation_tier: 'emulator' } }),
    }),
  );
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.settings.scenario, 'low_confidence');
  assertEquals(body.settings.attestation_tier, 'emulator');
});

Deno.test('dev-tools rejects unknown actions and invalid patches', async () => {
  const h = handler(DEV);
  const post = (b: unknown) => h(new Request('http://x/dev-tools', { method: 'POST', body: JSON.stringify(b) }));
  for (const b of [{ action: 'nuke' }, { action: 'set', patch: { scenario: 'bogus' } }, { action: 'set', patch: { x: 1 } }]) {
    const res = await post(b);
    assertEquals(res.status, 400, JSON.stringify(b));
    await res.body?.cancel();
  }
});

Deno.test('parsePatch validates every field', () => {
  assertEquals(parsePatch({ latency_ms: 0 }).ok, true);
  assertEquals(parsePatch({ latency_ms: 10_001 }).ok, false);
  assertEquals(parsePatch({ latency_ms: 1.5 }).ok, false);
  assertEquals(parsePatch({ ad_no_fill: 'yes' }).ok, false);
  assertEquals(parsePatch({ market_region: 'OTHER' }).ok, false);
  assertEquals(parsePatch([]).ok, false);
});

Deno.test('dev-tools mock-oauth validates provider and delegates (dev only)', async () => {
  const calls: string[] = [];
  const h = createDevToolsHandler({
    env: (k) => (DEV as Record<string, string>)[k],
    store: memoryStore,
    mockOAuth: (_req, provider) => {
      calls.push(provider);
      return Promise.resolve({ mode: 'linked' });
    },
  });
  const post = (body: unknown) => h(new Request('http://x/dev-tools', { method: 'POST', body: JSON.stringify(body) }));
  const bad = await post({ action: 'mock-oauth', provider: 'facebook' });
  assertEquals(bad.status, 400);
  assertEquals((await bad.json()).error.code, 'INVALID_PROVIDER');
  const ok = await post({ action: 'mock-oauth', provider: 'apple' });
  assertEquals(ok.status, 200);
  assertEquals(await ok.json(), { mode: 'linked' });
  assertEquals(calls, ['apple']);
  // Outside dev the whole function (incl. mock OAuth) is a 404.
  const prod = createDevToolsHandler({ env: () => 'prod', store: memoryStore, mockOAuth: () => Promise.reject(new Error('never')) });
  const res = await prod(new Request('http://x/dev-tools', { method: 'POST', body: JSON.stringify({ action: 'mock-oauth', provider: 'apple' }) }));
  assertEquals(res.status, 404);
  await res.body?.cancel();
});

Deno.test('dev-tools billing: plan toggle → signed RC events through the real webhook verifier; pack, reset, ad reward', async () => {
  const { signRcWebhook, verifyRcWebhook } = await import('../_shared/billing/signatures.ts');
  const { createRevenueCatWebhookHandler } = await import('../_shared/billing/handlers.ts');
  const { loadServerEnv } = await import('../_shared/env.ts');
  const { createServerProviders } = await import('../_shared/providers/index.ts');
  const UID = '11111111-1111-4111-8111-111111111111';
  const SECRET = 'dev-rc';
  const env = loadServerEnv((k) => ({ ...DEV, SUPABASE_SERVICE_ROLE_KEY: 'k', DEV_RC_WEBHOOK_SECRET: SECRET })[k as string]);
  const applied: { type: string; entitlement: string | null; periodType: string | null; isPack: boolean; expiresAt: string | null }[] = [];
  const webhook = createRevenueCatWebhookHandler({
    resolve: () => ({ env, providers: createServerProviders(env) }),
    auth: () => Promise.resolve(null),
    // deno-lint-ignore no-explicit-any
    store: { applyRcEvent: (e: any) => (applied.push(e), Promise.resolve('applied')) } as any,
    rateLimit: () => Promise.resolve(true),
    attestKeys: { get: () => Promise.resolve(null), record: () => Promise.resolve(true) },
  });
  const resets: string[] = [];
  const ssv: string[] = [];
  let settings = memoryStore();
  const h = createDevToolsHandler({
    env: (k) => (DEV as Record<string, string>)[k],
    store: () => settings,
    now: () => Date.parse('2026-12-19T12:00:00Z'),
    billing: {
      callerId: (req) => Promise.resolve(req.headers.get('authorization') ? UID : null),
      async sendRcEvent(body) {
        const raw = JSON.stringify(body);
        const sig = await signRcWebhook(SECRET, new TextEncoder().encode(raw), Math.floor(Date.now() / 1000));
        assertEquals((await verifyRcWebhook(SECRET, new TextEncoder().encode(raw), sig, Date.now())).valid, true);
        const res = await webhook(new Request('http://x/revenuecat-webhook', { method: 'POST', headers: { 'x-revenuecat-webhook-signature': sig }, body: raw }));
        return await res.json();
      },
      sendSsv: (_u, s) => (ssv.push(s), Promise.resolve({ ok: true, status: 'counted' })),
      resetQuotas: (_u, what) => (resets.push(what), Promise.resolve()),
      setRegion: (_u, r) => (resets.push(`region:${r}`), Promise.resolve()),
    },
  });
  const post = (body: unknown, auth = true) =>
    h(new Request('http://x/dev-tools', { method: 'POST', headers: auth ? { authorization: 'Bearer t' } : {}, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, json: await r.json() }));

  assertEquals((await post({ action: 'billing-plan', plan: 'trial' })).json.results, [{ ok: true, result: 'applied' }]);
  assertEquals([applied[0]!.type, applied[0]!.entitlement, applied[0]!.periodType], ['INITIAL_PURCHASE', 'pro', 'TRIAL']);
  assertEquals(Date.parse(applied[0]!.expiresAt!) - Date.parse('2026-12-19T12:00:00Z'), 7 * 86_400_000, '7-day trial');
  await post({ action: 'billing-plan', plan: 'pro_monthly' });
  assertEquals(Date.parse(applied[1]!.expiresAt!) - Date.parse('2026-12-19T12:00:00Z'), 30 * 86_400_000);
  await post({ action: 'billing-plan', plan: 'free' });
  assertEquals(applied[2]!.type, 'EXPIRATION');
  await post({ action: 'billing-event', type: 'CANCELLATION' });
  assertEquals(applied[3]!.type, 'CANCELLATION');
  await post({ action: 'grant-pack' });
  assertEquals([applied[4]!.type, applied[4]!.isPack, applied[4]!.entitlement], ['NON_RENEWING_PURCHASE', true, null]);

  assertEquals((await post({ action: 'billing-plan', plan: 'gold' })).json.error.code, 'INVALID_PLAN');
  assertEquals((await post({ action: 'billing-event', type: 'REFUND' })).json.error.code, 'INVALID_EVENT');
  assertEquals((await post({ action: 'grant-pack' }, false)).status, 401, 'billing actions need a signed-in caller');

  assertEquals((await post({ action: 'reset-quotas', what: 'ad' })).json, { reset: 'ad' });
  assertEquals((await post({ action: 'reset-quotas', what: 'everything' })).status, 400);
  await post({ action: 'set', patch: { market_region: 'US' } });
  assertEquals(resets, ['ad', 'region:US'], 'region toggle also moves the caller’s quota region');

  const session = 'a'.repeat(32);
  assertEquals((await post({ action: 'simulate-ad-reward', ad_session: session })).json.result.status, 'counted');
  assertEquals((await post({ action: 'simulate-ad-reward', ad_session: 'x' })).status, 400);
  settings = { ...memoryStore(), get: () => Promise.resolve({ ...defaults, ad_no_fill: true }) };
  assertEquals((await post({ action: 'simulate-ad-reward', ad_session: session })).json, { no_fill: true });
  assertEquals(ssv, [session]);
});
