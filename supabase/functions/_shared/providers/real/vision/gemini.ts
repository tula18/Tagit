/**
 * GeminiVisionAdapter (AI_VISION_PROVIDER=gemini): generateContent REST with inline image bytes,
 * `responseMimeType: 'application/json'` + `responseSchema` (OpenAPI subset of the Stage A schema).
 * Paid tier only in beta/prod (spec .env note).
 */
import { STAGE_A_JSON_SCHEMA, STAGE_A_SYSTEM_PROMPT, buildStageAUserText, toOpenApiSchema } from '@tagit/shared/schemas/stageA.ts';

import type { VisionProviderAdapter, VisionRequest, VisionResult } from '../../types.ts';
import { type RealVisionConfig, VisionProviderError, httpError, imagesForTier, loadBase64Images, modelFor, parseStageA, withDeadline } from './common.ts';

const P = 'gemini';
const RESPONSE_SCHEMA = toOpenApiSchema(STAGE_A_JSON_SCHEMA);

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

export class GeminiVisionAdapter implements VisionProviderAdapter {
  readonly name = 'GeminiVisionAdapter';
  readonly isMock = false;
  readonly provider = 'gemini' as const;

  constructor(private readonly cfg: RealVisionConfig) {}

  async identify(req: VisionRequest): Promise<VisionResult> {
    const model = modelFor(this.cfg, req);
    const fetchImpl = this.cfg.fetch ?? fetch;
    const base = (this.cfg.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const started = Date.now();

    const body = await withDeadline(P, req.timeoutMs, async (signal) => {
      const images = await loadBase64Images(P, imagesForTier(req), fetchImpl, signal);
      const res = await fetchImpl(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.cfg.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: STAGE_A_SYSTEM_PROMPT }] },
          contents: [
            {
              role: 'user',
              parts: [
                ...images.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
                { text: buildStageAUserText({ ocrText: req.ocrText, barcodeGtin: req.barcodeGtin, locale: req.locale, photoSlots: images.map((i) => i.slot) }) },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0 },
        }),
      });
      if (!res.ok) throw httpError(P, res.status, await res.text());
      return (await res.json()) as GeminiResponse;
    });

    if (body.promptFeedback?.blockReason) throw new VisionProviderError('refusal', P, `blocked: ${body.promptFeedback.blockReason}`);
    const cand = body.candidates?.[0];
    if (cand?.finishReason === 'SAFETY' || cand?.finishReason === 'PROHIBITED_CONTENT') throw new VisionProviderError('refusal', P, cand.finishReason);
    if (cand?.finishReason === 'MAX_TOKENS') throw new VisionProviderError('schema', P, 'output truncated (MAX_TOKENS)');
    const text = cand?.content?.parts?.map((p) => p.text ?? '').join('');
    return {
      stageA: parseStageA(P, text),
      provider: 'gemini',
      model,
      latencyMs: Date.now() - started,
      usage: { inputTokens: body.usageMetadata?.promptTokenCount ?? 0, outputTokens: body.usageMetadata?.candidatesTokenCount ?? 0 },
    };
  }
}
