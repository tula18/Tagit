/**
 * Shared plumbing for the real vision adapters: the classified error every adapter throws, the 4s
 * AbortController deadline, image loading (signed URL → base64) and Stage A validation.
 * Error kinds drive the §7.5 routing: timeout / 5xx / network / schema → cross-provider fallback;
 * 4xx / refusal → hard failure (scan-credit refund).
 */
import { type StageA, validateStageA } from '@tagit/shared/schemas/stageA.ts';

import { base64UrlEncode } from '../../../crypto.ts';
import type { VisionRequest } from '../../types.ts';

export type VisionErrorKind = 'timeout' | 'http_5xx' | 'http_4xx' | 'network' | 'schema' | 'refusal' | 'config';

export class VisionProviderError extends Error {
  constructor(
    readonly kind: VisionErrorKind,
    readonly provider: string,
    message: string,
    readonly status?: number,
  ) {
    super(`${provider}: ${kind}: ${message}`);
    this.name = 'VisionProviderError';
  }

  /** §7.5: only timeout / 5xx / Zod failure trigger AI_VISION_FALLBACK_PROVIDER (network ≈ 5xx). */
  get fallbackEligible(): boolean {
    return this.kind === 'timeout' || this.kind === 'http_5xx' || this.kind === 'network' || this.kind === 'schema';
  }
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Runs `fn` with an AbortSignal that fires after `ms`; maps abort to a `timeout` VisionProviderError. */
export async function withDeadline<T>(provider: string, ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('deadline', 'TimeoutError')), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (e instanceof VisionProviderError) throw e;
    if (ctrl.signal.aborted) throw new VisionProviderError('timeout', provider, `no answer within ${ms}ms`);
    throw new VisionProviderError('network', provider, e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
}

export function httpError(provider: string, status: number, detail: string): VisionProviderError {
  return new VisionProviderError(status >= 500 || status === 429 ? 'http_5xx' : 'http_4xx', provider, `HTTP ${status} ${detail.slice(0, 200)}`, status);
}

/** Standard base64 (not URL-safe) for inline image parts. */
export function bytesToBase64(bytes: Uint8Array): string {
  return base64UrlEncode(bytes).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(bytes.length / 3) * 4, '=');
}

/** Images to send: fast tier = Photo 1 only; escalation = up to 3 photos (front, detail, label). */
export function imagesForTier(req: VisionRequest): VisionRequest['images'] {
  const ordered = [...req.images].sort((a, b) => ['front', 'detail', 'label'].indexOf(a.slot) - ['front', 'detail', 'label'].indexOf(b.slot));
  return req.tier === 'fast' ? ordered.slice(0, 1) : ordered.slice(0, 3);
}

/** Resolves each image to base64, fetching its signed URL when needed (counts against the deadline). */
export async function loadBase64Images(
  provider: string,
  images: VisionRequest['images'],
  fetchImpl: FetchLike,
  signal: AbortSignal,
): Promise<{ slot: string; mimeType: string; data: string }[]> {
  return await Promise.all(
    images.map(async (img) => {
      if (img.base64) return { slot: img.slot, mimeType: img.mimeType, data: img.base64 };
      if (!img.signedUrl) throw new VisionProviderError('config', provider, `image ${img.slot} has no source`);
      const res = await fetchImpl(img.signedUrl, { signal });
      if (!res.ok) throw new VisionProviderError('http_4xx', provider, `image ${img.slot} fetch HTTP ${res.status}`, res.status);
      return { slot: img.slot, mimeType: img.mimeType, data: bytesToBase64(new Uint8Array(await res.arrayBuffer())) };
    }),
  );
}

/** Parses a JSON string produced by a provider and validates it against the Stage A contract. */
export function parseStageA(provider: string, text: string | null | undefined): StageA {
  if (!text) throw new VisionProviderError('schema', provider, 'empty structured output');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new VisionProviderError('schema', provider, 'output is not JSON');
  }
  const v = validateStageA(raw);
  if (!v.ok) throw new VisionProviderError('schema', provider, v.issues.join('; '));
  return v.value;
}

/** Built-in model defaults (§7.5 table) when AI_VISION_FAST_MODEL / AI_VISION_ESCALATION_MODEL are blank. */
export const DEFAULT_MODELS = {
  anthropic: { fast: 'claude-haiku-5-5', escalation: 'claude-sonnet-5-5' },
  gemini: { fast: 'gemini-3.1-flash-lite', escalation: 'gemini-3-flash-preview' },
  openai: { fast: 'gpt-6.1-terra', escalation: 'gpt-6.1-terra' },
} as const;

export interface RealVisionConfig {
  apiKey: string;
  fastModel: string;
  escalationModel: string;
  fetch?: FetchLike;
  /** Override for tests (recorded-response replay). */
  baseUrl?: string;
}

export const modelFor = (cfg: RealVisionConfig, req: VisionRequest) => req.model ?? (req.tier === 'fast' ? cfg.fastModel : cfg.escalationModel);
