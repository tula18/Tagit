/**
 * Server env snapshot for Edge Functions. A missing APP_ENV is treated as prod (mocks rejected).
 * All parsing/guard logic lives in @tagit/shared/env (shared with the mobile client).
 */
import {
  type AppEnv,
  type FallbackVisionProvider,
  type VisionProviderName,
  resolveFallbackProvider,
  resolveServerAppEnv,
  resolveVisionProvider,
} from '@tagit/shared/env.ts';
import { assertSecretsPresent } from '@tagit/shared/env/requiredSecrets.ts';

export type EnvLookup = (key: string) => string | undefined;

export interface ServerEnv {
  appEnv: AppEnv;
  visionProvider: VisionProviderName;
  visionFallback: FallbackVisionProvider;
  get: EnvLookup;
}

export const denoEnv: EnvLookup = (key) => Deno.env.get(key);

/**
 * Resolves and validates the server environment. Throws EnvSafetyError on:
 * invalid APP_ENV, AI_VISION_PROVIDER=mock outside dev, or any missing beta/prod secret.
 */
export function loadServerEnv(get: EnvLookup = denoEnv): ServerEnv {
  const appEnv = resolveServerAppEnv(get('APP_ENV'));
  const visionProvider = resolveVisionProvider(appEnv, get('AI_VISION_PROVIDER'));
  const visionFallback = resolveFallbackProvider(appEnv, get('AI_VISION_FALLBACK_PROVIDER'));
  assertSecretsPresent('server', appEnv, get);
  return { appEnv, visionProvider, visionFallback, get };
}

/** NEW_PRICE_ESTIMATE=on: Israeli prices also use today's new price in Israel (docs/PRICING_ENGINE.md, E1). */
export const newPriceOn = (env: ServerEnv): boolean => (env.get('NEW_PRICE_ESTIMATE') ?? '').trim().toLowerCase() === 'on';
