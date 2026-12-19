/**
 * Dev-only server mocks (APP_ENV=dev). Zero outbound network: storage, attestation, vision, comps,
 * billing/ads (locally signed webhooks + SSV), auth (Apple revoke skipped), console telemetry + push.
 */
import type { ServerEnv } from '../../env.ts';
import type { ServerProviders } from '../types.ts';
import { LocalStorageAdapter } from './localStorage.ts';
import { MockAdAdapter, MockBillingAdapter } from './mockBilling.ts';
import { MockAttestationAdapter } from './mockAttestation.ts';
import { resolveScenario, MockCompsAdapter, MockVisionAdapter } from './mockVision.ts';


export function createDevServerProviders(env: ServerEnv): ServerProviders {
  const mock = {
    latencyMs: Math.max(0, Number(env.get('DEV_MOCK_LATENCY_MS') ?? 250) || 0),
    defaultScenario: resolveScenario(env.get('DEV_MOCK_SCENARIO'), 'default'),
  };
  const supabaseUrl = (env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321').replace(/\/$/, '');
  return {
    vision: new MockVisionAdapter(mock),
    comps: new MockCompsAdapter(mock),
    storage: new LocalStorageAdapter({
      internalUrl: supabaseUrl,
      publicUrl: env.get('DEV_PUBLIC_SUPABASE_URL') ?? 'http://127.0.0.1:54321',
      serviceRoleKey: env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    }),
    attestation: new MockAttestationAdapter(),
    billing: new MockBillingAdapter(env.get('DEV_RC_WEBHOOK_SECRET') ?? ''),
    ads: new MockAdAdapter(env.get('DEV_SSV_SIGNING_SECRET') ?? ''),
    auth: {
      name: 'MockAuthAdapter',
      isMock: true,
      revokeAppleToken: (userId) => {
        console.log('[auth] dev: skip Apple revoke', JSON.stringify({ userId }));
        return Promise.resolve();
      },
    },
    telemetry: {
      name: 'ConsoleTelemetryAdapter',
      isMock: true,
      event: (name, props = {}) => console.log('[telemetry]', JSON.stringify({ name, props })),
      error: (error, context = {}) =>
        console.warn('[telemetry] error', JSON.stringify({ message: String(error), context })),
    },
    push: {
      name: 'ConsolePushAdapter',
      isMock: true,
      send: (tokens, message) => {
        console.log('[push]', JSON.stringify({ tokens: tokens.length, message }));
        return Promise.resolve();
      },
    },
  };
}
