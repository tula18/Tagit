/**
 * AnthropicVisionAdapter (AI_VISION_PROVIDER=anthropic): Messages API via the official SDK, image
 * blocks (url source for signed Storage URLs, base64 otherwise) and the Stage A contract enforced with
 * structured outputs (`output_config.format` json_schema) — works on every current Claude model,
 * including those that reject forced tool_choice. Zod re-validates; the SDK never retries (the 4s
 * deadline + cross-provider fallback own retry policy).
 */
import Anthropic from '@anthropic-ai/sdk';
import { STAGE_A_JSON_SCHEMA, STAGE_A_SYSTEM_PROMPT, buildStageAUserText } from '@tagit/shared/schemas/stageA.ts';

import type { VisionProviderAdapter, VisionRequest, VisionResult } from '../../types.ts';
import { type RealVisionConfig, VisionProviderError, httpError, imagesForTier, modelFor, parseStageA, withDeadline } from './common.ts';

const P = 'anthropic';

/**
 * Stage A is a single structured extraction under a 4 s deadline, so extended thinking is turned off
 * wherever the model allows it (5.x models think by default, which would eat the deadline):
 * - Haiku 5.x: `disabled` (accepted at its default effort, medium).
 * - Sonnet 5.5: `disabled` is rejected; `between_tools` is its no-thinking mode (default effort high).
 * - Opus 5.5 / Fable / Mythos: thinking cannot be turned off; lowest effort instead.
 * - Older models (4.x): no thinking unless asked, so nothing is sent.
 */
export function thinkingParams(model: string): Record<string, unknown> {
  if (/^claude-haiku-5/.test(model)) return { thinking: { type: 'disabled' } };
  if (/^claude-sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' } };
  if (/^claude-(opus-5-5|fable|mythos)/.test(model)) return { effort: 'low' };
  return {};
}

export class AnthropicVisionAdapter implements VisionProviderAdapter {
  readonly name = 'AnthropicVisionAdapter';
  readonly isMock = false;
  readonly provider = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(private readonly cfg: RealVisionConfig) {
    this.client = new Anthropic({
      apiKey: cfg.apiKey,
      maxRetries: 0,
      ...(cfg.baseUrl ? { baseURL: cfg.baseUrl } : {}),
      ...(cfg.fetch ? { fetch: cfg.fetch as typeof fetch } : {}),
    });
  }

  async identify(req: VisionRequest): Promise<VisionResult> {
    const model = modelFor(this.cfg, req);
    const images = imagesForTier(req);
    const started = Date.now();
    const content: Anthropic.ContentBlockParam[] = images.map((img) =>
      img.signedUrl
        ? { type: 'image', source: { type: 'url', url: img.signedUrl } }
        : { type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.base64 ?? '' } },
    );
    content.push({
      type: 'text',
      text: buildStageAUserText({ ocrText: req.ocrText, barcodeGtin: req.barcodeGtin, locale: req.locale, photoSlots: images.map((i) => i.slot) }),
    });

    const message = await withDeadline(P, req.timeoutMs, async (signal) => {
      try {
        return await this.client.messages.create(
          {
            model,
            max_tokens: 2048,
            system: STAGE_A_SYSTEM_PROMPT,
            messages: [{ role: 'user', content }],
            ...(() => {
              const t = thinkingParams(model);
              return {
                ...(t.thinking ? { thinking: t.thinking } : {}),
                output_config: { format: { type: 'json_schema', schema: STAGE_A_JSON_SCHEMA }, ...(t.effort ? { effort: t.effort } : {}) },
              };
            })(),
          } as Anthropic.MessageCreateParamsNonStreaming,
          { signal },
        );
      } catch (e) {
        if (e instanceof Anthropic.APIError && typeof e.status === 'number') throw httpError(P, e.status, e.message);
        throw e;
      }
    });

    if (message.stop_reason === 'refusal') throw new VisionProviderError('refusal', P, 'model declined the request');
    if (message.stop_reason === 'max_tokens') throw new VisionProviderError('schema', P, 'output truncated (max_tokens)');
    const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return {
      stageA: parseStageA(P, text),
      provider: 'anthropic',
      model,
      latencyMs: Date.now() - started,
      usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
    };
  }
}
