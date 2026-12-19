/**
 * OpenAIVisionAdapter (AI_VISION_PROVIDER=openai): Responses API REST with `input_image` parts and a
 * strict JSON Schema structured output (`text.format`), same Stage A contract.
 */
import { STAGE_A_JSON_SCHEMA, STAGE_A_SYSTEM_PROMPT, buildStageAUserText } from '@tagit/shared/schemas/stageA.ts';

import type { VisionProviderAdapter, VisionRequest, VisionResult } from '../../types.ts';
import { type RealVisionConfig, VisionProviderError, httpError, imagesForTier, modelFor, parseStageA, withDeadline } from './common.ts';

const P = 'openai';

interface OpenAIResponse {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class OpenAIVisionAdapter implements VisionProviderAdapter {
  readonly name = 'OpenAIVisionAdapter';
  readonly isMock = false;
  readonly provider = 'openai' as const;

  constructor(private readonly cfg: RealVisionConfig) {}

  async identify(req: VisionRequest): Promise<VisionResult> {
    const model = modelFor(this.cfg, req);
    const fetchImpl = this.cfg.fetch ?? fetch;
    const base = (this.cfg.baseUrl ?? 'https://api.openai.com').replace(/\/$/, '');
    const images = imagesForTier(req);
    const started = Date.now();

    const body = await withDeadline(P, req.timeoutMs, async (signal) => {
      const res = await fetchImpl(`${base}/v1/responses`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify({
          model,
          instructions: STAGE_A_SYSTEM_PROMPT,
          input: [
            {
              role: 'user',
              content: [
                ...images.map((i) => ({
                  type: 'input_image',
                  image_url: i.signedUrl ?? `data:${i.mimeType};base64,${i.base64 ?? ''}`,
                  detail: 'auto',
                })),
                { type: 'input_text', text: buildStageAUserText({ ocrText: req.ocrText, barcodeGtin: req.barcodeGtin, locale: req.locale, photoSlots: images.map((i) => i.slot) }) },
              ],
            },
          ],
          text: { format: { type: 'json_schema', name: 'stage_a', strict: true, schema: STAGE_A_JSON_SCHEMA } },
          store: false,
        }),
      });
      if (!res.ok) throw httpError(P, res.status, await res.text());
      return (await res.json()) as OpenAIResponse;
    });

    const parts = (body.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
    if (parts.some((p) => p.type === 'refusal')) throw new VisionProviderError('refusal', P, 'model refused');
    if (body.status === 'incomplete') throw new VisionProviderError('schema', P, `incomplete: ${body.incomplete_details?.reason ?? 'unknown'}`);
    const text = parts.filter((p) => p.type === 'output_text').map((p) => p.text ?? '').join('');
    return {
      stageA: parseStageA(P, text),
      provider: 'openai',
      model,
      latencyMs: Date.now() - started,
      usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 },
    };
  }
}
