/**
 * POST-handler scaffolding shared by every app-facing Edge Function: env/provider resolution
 * (env guards → 500 with the guard code), CORS preflight, method check, raw-body capture (needed for
 * the assertion request hash), JSON parsing, and a catch-all that never leaks internals.
 */
import type { ServerEnv } from './env.ts';
import { corsHeaders, envFailure, errorBody, json } from './http.ts';
import { isServiceSkipped } from './providers/skipped.ts';
import type { ServerProviders } from './providers/types.ts';

export interface AuthUser {
  id: string;
  isAnonymous: boolean;
  email?: string | null;
}

/** Resolves the caller from `Authorization: Bearer <jwt>`; null when missing/invalid. */
export type AuthLookup = (req: Request) => Promise<AuthUser | null>;

export interface PostContext {
  req: Request;
  env: ServerEnv;
  providers: ServerProviders;
  raw: string;
  body: Record<string, unknown>;
  reply: (body: unknown, status?: number) => Response;
  fail: (status: number, code: string, message: string) => Response;
}

export function postHandler(
  resolve: () => { env: ServerEnv; providers: ServerProviders },
  run: (ctx: PostContext) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    let env: ServerEnv;
    let providers: ServerProviders;
    try {
      ({ env, providers } = resolve());
    } catch (e) {
      return envFailure(e);
    }
    const reply = (body: unknown, status = 200) => json(body, status, env.appEnv);
    const fail = (status: number, code: string, message: string) => reply(errorBody(code, message), status);
    if (req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', 'use POST');

    const raw = await req.text();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return fail(400, 'BAD_JSON', 'body must be JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'BAD_JSON', 'body must be a JSON object');

    try {
      return await run({ req, env, providers, raw, body: body as Record<string, unknown>, reply, fail });
    } catch (e) {
      // Staging only: a service that is not connected yet answers with a clear notice, never a fake success.
      if (isServiceSkipped(e)) return reply({ ...errorBody(e.code, e.message), service: e.service }, 503);
      providers.telemetry.error(e, { fn: new URL(req.url).pathname });
      return fail(500, 'INTERNAL', 'unexpected error');
    }
  };
}

export const bearer = (req: Request): string | null => req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
