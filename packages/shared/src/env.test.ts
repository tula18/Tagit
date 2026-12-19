import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ENV_ERROR,
  EnvSafetyError,
  assertEnvMatch,
  assertMockAllowed,
  assertBuildProfileEnv,
  assertNoMockAdapters,
  isStoreAppEnv,
  resolveClientAppEnv,
  resolveFallbackProvider,
  resolveServerAppEnv,
  resolveVisionProvider,
} from './env.ts';
import { assertSecretsPresent, missingClientSecrets, missingServerSecrets } from './env/requiredSecrets.ts';

const throwsCode = (fn: () => unknown, code: string) =>
  assert.throws(fn, (e: unknown) => e instanceof EnvSafetyError && e.code === code);

describe('resolveServerAppEnv', () => {
  it('treats a missing APP_ENV as prod', () => {
    assert.equal(resolveServerAppEnv(undefined), 'prod');
    assert.equal(resolveServerAppEnv(''), 'prod');
    assert.equal(resolveServerAppEnv('  '), 'prod');
  });
  it('accepts dev/staging/beta/prod case-insensitively', () => {
    assert.equal(resolveServerAppEnv('dev'), 'dev');
    assert.equal(resolveServerAppEnv('Staging'), 'staging');
    assert.equal(resolveServerAppEnv(' BETA '), 'beta');
    assert.equal(resolveServerAppEnv('prod'), 'prod');
  });
  it('rejects unknown values', () => throwsCode(() => resolveServerAppEnv('stage'), ENV_ERROR.INVALID_APP_ENV));
});

describe('resolveClientAppEnv', () => {
  it('defaults to dev only in debug builds and prod in release builds', () => {
    assert.equal(resolveClientAppEnv(undefined, true), 'dev');
    assert.equal(resolveClientAppEnv(undefined, false), 'prod');
  });
  it('honours an explicit value', () => assert.equal(resolveClientAppEnv('beta', true), 'beta'));
  it('rejects unknown values', () => throwsCode(() => resolveClientAppEnv('local', true), ENV_ERROR.INVALID_APP_ENV));
  it('allows staging only in a debug (dev-client) build', () => {
    assert.equal(resolveClientAppEnv('staging', true), 'staging');
    throwsCode(() => resolveClientAppEnv('staging', false), ENV_ERROR.STAGING_FORBIDDEN);
  });
});

describe('store build guard', () => {
  it('marks only beta and prod as store environments', () => {
    assert.deepEqual(['dev', 'staging', 'beta', 'prod'].map((e) => isStoreAppEnv(e as never)), [false, false, true, true]);
  });
  for (const env of ['dev', 'staging'] as const) {
    it(`refuses APP_ENV=${env} in the preview and production EAS profiles`, () => {
      throwsCode(() => assertBuildProfileEnv('preview', env), ENV_ERROR.STAGING_FORBIDDEN);
      throwsCode(() => assertBuildProfileEnv('production', env), ENV_ERROR.STAGING_FORBIDDEN);
    });
  }
  it('accepts the matching store env and any env in non-store profiles', () => {
    assert.doesNotThrow(() => assertBuildProfileEnv('preview', 'beta'));
    assert.doesNotThrow(() => assertBuildProfileEnv('production', 'prod'));
    throwsCode(() => assertBuildProfileEnv('production', 'beta'), ENV_ERROR.STAGING_FORBIDDEN);
    assert.doesNotThrow(() => assertBuildProfileEnv('development', 'staging'));
    assert.doesNotThrow(() => assertBuildProfileEnv(undefined, 'staging'));
  });
});

describe('mock guard', () => {
  it('allows mocks in dev', () => assert.doesNotThrow(() => assertMockAllowed('dev', 'Dev Menu')));
  for (const env of ['staging', 'beta', 'prod'] as const) {
    it(`throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV for any mock attempt in ${env}`, () => {
      throwsCode(() => assertMockAllowed(env, 'Dev Menu'), ENV_ERROR.DEV_MOCKS_FORBIDDEN);
      throwsCode(() => resolveVisionProvider(env, 'mock'), ENV_ERROR.DEV_MOCKS_FORBIDDEN);
      throwsCode(() => resolveFallbackProvider(env, 'mock'), ENV_ERROR.DEV_MOCKS_FORBIDDEN);
      throwsCode(
        () => assertNoMockAdapters(env, { billing: { name: 'MockBillingAdapter', isMock: true } }),
        ENV_ERROR.DEV_MOCKS_FORBIDDEN,
      );
    });
  }
  it('passes real adapters outside dev', () =>
    assert.doesNotThrow(() => assertNoMockAdapters('prod', { billing: { name: 'RevenueCatBillingAdapter', isMock: false } })));
  it('ignores mock adapters in dev', () =>
    assert.doesNotThrow(() => assertNoMockAdapters('dev', { billing: { name: 'MockBillingAdapter', isMock: true } })));
});

describe('resolveVisionProvider', () => {
  it('resolves blank to mock in dev', () => assert.equal(resolveVisionProvider('dev', ''), 'mock'));
  it('requires a value in beta', () => throwsCode(() => resolveVisionProvider('beta', undefined), ENV_ERROR.MISSING_SECRETS));
  it('accepts real providers', () => assert.equal(resolveVisionProvider('beta', 'Anthropic'), 'anthropic'));
  it('rejects unknown providers', () => throwsCode(() => resolveVisionProvider('dev', 'llama'), ENV_ERROR.INVALID_VALUE));
  it('fallback defaults to none', () => assert.equal(resolveFallbackProvider('beta', undefined), 'none'));
});

describe('assertEnvMatch', () => {
  it('passes when equal', () => assert.doesNotThrow(() => assertEnvMatch('beta', 'beta')));
  it('fails fast on mismatch', () => throwsCode(() => assertEnvMatch('prod', 'beta'), ENV_ERROR.MISMATCH));
});

describe('required secrets', () => {
  const empty = () => undefined;
  it('requires zero Beta secrets in dev', () => {
    assert.deepEqual(missingServerSecrets('dev', empty), []);
    assert.deepEqual(missingClientSecrets('dev', empty), []);
  });
  it('lists every missing secret in beta, including only the selected provider key', () => {
    const env: Record<string, string> = { AI_VISION_PROVIDER: 'anthropic' };
    const missing = missingServerSecrets('beta', (k) => env[k]);
    assert.ok(missing.includes('ANTHROPIC_API_KEY'));
    assert.ok(!missing.includes('GEMINI_API_KEY'));
    assert.ok(missing.includes('SCRAPINGDOG_API_KEY | SEARCHAPI_API_KEY'));
    throwsCode(() => assertSecretsPresent('server', 'beta', (k) => env[k]), ENV_ERROR.MISSING_SECRETS);
  });
  it('adds the fallback provider key', () => {
    const env: Record<string, string> = { AI_VISION_PROVIDER: 'anthropic', AI_VISION_FALLBACK_PROVIDER: 'gemini' };
    assert.ok(missingServerSecrets('prod', (k) => env[k]).includes('GEMINI_API_KEY'));
  });
  it('accepts any one alternative of a requirement group', () => {
    const env: Record<string, string> = { AI_VISION_PROVIDER: 'openai', SEARCHAPI_API_KEY: 'x', TRAWL_API_KEY: 'y' };
    const missing = missingServerSecrets('beta', (k) => env[k]);
    assert.ok(!missing.some((m) => m.includes('SEARCHAPI_API_KEY')));
    assert.ok(!missing.some((m) => m.includes('TRAWL_API_KEY')));
  });
  it('never requires paid sold comps (CompsAPI / Trawl) in any environment', () => {
    for (const env of ['staging', 'beta', 'prod'] as const) {
      const missing = missingServerSecrets(env, (k) => (k === 'AI_VISION_PROVIDER' ? 'anthropic' : undefined));
      assert.ok(!missing.some((m) => m.includes('COMPSAPI_KEY') || m.includes('TRAWL_API_KEY')), env);
    }
  });
  it('staging requires only Supabase, the pepper and the selected AI key', () => {
    const env: Record<string, string> = { AI_VISION_PROVIDER: 'anthropic' };
    assert.deepEqual(missingServerSecrets('staging', (k) => env[k]).sort(), ['ANTHROPIC_API_KEY', 'DEVICE_KEY_PEPPER', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL']);
    assert.deepEqual(missingClientSecrets('staging', empty), ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']);
  });
  it('beta still requires R2 and every store service', () => {
    const missing = missingServerSecrets('beta', (k) => (k === 'AI_VISION_PROVIDER' ? 'anthropic' : undefined));
    for (const k of ['R2_BUCKET_NAME', 'APPLE_PRIVATE_KEY_P8', 'GOOGLE_PLAY_INTEGRITY_SA_JSON', 'REVENUECAT_WEBHOOK_SECRET']) assert.ok(missing.includes(k), k);
  });
  it('lists missing client secrets in prod', () => {
    assert.ok(missingClientSecrets('prod', empty).includes('EXPO_PUBLIC_REVENUECAT_IOS_KEY'));
  });
});
