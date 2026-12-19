/** Response helpers. Every response carries x-tagit-app-env so the client can run assertEnvMatch(). */
import { APP_ENV_HEADER, type AppEnv, EnvSafetyError } from '@tagit/shared/env.ts';

export const corsHeaders: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': APP_ENV_HEADER,
};

export function json(body: unknown, status: number, appEnv: AppEnv | null): Response {
  const headers = new Headers({ ...corsHeaders, 'content-type': 'application/json; charset=utf-8' });
  if (appEnv) headers.set(APP_ENV_HEADER, appEnv);
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

/** Maps env-guard failures to a 500 with the guard code (never leaks secret values — only key names). */
export function envFailure(e: unknown): Response {
  if (e instanceof EnvSafetyError) return json(errorBody(e.code, e.message), 500, null);
  throw e;
}
