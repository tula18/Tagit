/** Server-side hard safety guard (§3.4.2): APP_ENV=beta|prod must throw on any mock attempt. */
import { assertEquals, assertThrows } from '@std/assert';
import { assertNoMockAdapters, ENV_ERROR, EnvSafetyError } from '@tagit/shared/env.ts';
import { SERVER_REQUIRED } from '@tagit/shared/env/requiredSecrets.ts';

import { describeProviders, getProviders } from './index.ts';
import { createDevServerProviders } from './dev/index.ts';
import { loadServerEnv } from '../env.ts';

/** A complete fake beta secret set (values are placeholders, never real keys). */
function fullSecrets(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const r of SERVER_REQUIRED) env[typeof r === 'string' ? r : r[0]!] = 'placeholder';
  return { ...env, ANTHROPIC_API_KEY: 'placeholder', ...extra };
}

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof EnvSafetyError ? e.code : `non-guard: ${e}`;
  }
  return undefined;
};

Deno.test('dev: mocks selected with zero beta secrets', () => {
  const { providers } = getProviders((k) => ({ APP_ENV: 'dev' } as Record<string, string>)[k]);
  const adapters = describeProviders(providers);
  assertEquals(Object.values(adapters).every((a) => a.isMock), true);
  assertEquals(adapters.vision!.name, 'MockVisionAdapter');
});

Deno.test('dev: blank AI_VISION_PROVIDER resolves to mock', () => {
  assertEquals(loadServerEnv((k) => ({ APP_ENV: 'dev', AI_VISION_PROVIDER: '' } as Record<string, string>)[k]).visionProvider, 'mock');
});

for (const appEnv of ['beta', 'prod']) {
  Deno.test(`${appEnv}: AI_VISION_PROVIDER=mock throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV`, () => {
    const env = fullSecrets({ APP_ENV: appEnv, AI_VISION_PROVIDER: 'mock' });
    assertEquals(codeOf(() => getProviders((k) => env[k])), ENV_ERROR.DEV_MOCKS_FORBIDDEN);
  });

  Deno.test(`${appEnv}: dev mock adapters are rejected by the guard (factory-bug simulation)`, () => {
    const env = loadServerEnv((k) => fullSecrets({ APP_ENV: appEnv, AI_VISION_PROVIDER: 'anthropic' })[k]);
    const mocks = createDevServerProviders({ ...env, appEnv: 'dev' });
    const err = assertThrows(() => assertNoMockAdapters(env.appEnv, { ...mocks }), EnvSafetyError);
    assertEquals(err.code, ENV_ERROR.DEV_MOCKS_FORBIDDEN);
  });

  Deno.test(`${appEnv}: a full secret set selects only real adapters`, () => {
    const env = fullSecrets({ APP_ENV: appEnv, AI_VISION_PROVIDER: 'anthropic' });
    const adapters = describeProviders(getProviders((k) => env[k]).providers);
    assertEquals(Object.values(adapters).some((a) => a.isMock), false);
    assertEquals(adapters.vision!.name, 'AnthropicVisionAdapter');
  });

  Deno.test(`${appEnv}: missing secrets fail fast with the full list`, () => {
    const env: Record<string, string> = { APP_ENV: appEnv, AI_VISION_PROVIDER: 'gemini' };
    try {
      getProviders((k) => env[k]);
      throw new Error('expected failure');
    } catch (e) {
      if (!(e instanceof EnvSafetyError)) throw e;
      assertEquals(e.code, ENV_ERROR.MISSING_SECRETS);
      assertEquals(e.details.includes('GEMINI_API_KEY'), true);
      assertEquals(e.details.includes('ANTHROPIC_API_KEY'), false);
    }
  });
}

Deno.test('missing APP_ENV on the server is treated as prod (mocks rejected)', () => {
  const env = fullSecrets({ AI_VISION_PROVIDER: 'mock' });
  assertEquals(codeOf(() => getProviders((k) => env[k])), ENV_ERROR.DEV_MOCKS_FORBIDDEN);
});

Deno.test('1-line provider swap: gemini / openai selected purely by env', () => {
  for (const [provider, name, key] of [
    ['gemini', 'GeminiVisionAdapter', 'GEMINI_API_KEY'],
    ['openai', 'OpenAIVisionAdapter', 'OPENAI_API_KEY'],
  ] as const) {
    const env = fullSecrets({ APP_ENV: 'beta', AI_VISION_PROVIDER: provider, [key]: 'placeholder' });
    assertEquals(describeProviders(getProviders((k) => env[k]).providers).vision!.name, name);
  }
});
