/**
 * On-device barcode + Latin OCR (spec §7.1 step 2), $0:
 *  - Barcodes: expo-camera `scanFromURLAsync` on the captured still (live scanning uses CameraView
 *    `onBarcodeScanned` on the Scan screen in Phase 3).
 *  - Text: expo-text-extractor (ML Kit on Android, Apple Vision on iOS), Latin model labels only;
 *    Hebrew labels are routed to the Stage A vision provider.
 */
import { scanFromURLAsync } from 'expo-camera';
import { extractTextFromImage, isSupported as ocrSupported } from 'expo-text-extractor';

import { type OcrSummary, pickGtin, summarizeOcr } from './ocrParse';

export interface LabelReadResult extends OcrSummary {
  gtin: string | null;
}

const EMPTY: OcrSummary = { latinLines: [], modelTokens: [], hebrewDetected: false, labelText: null };

/** Never throws: OCR is a free accuracy boost, so any native failure degrades to "nothing found". */
export async function readLabel(uri: string): Promise<LabelReadResult> {
  const [barcodes, lines] = await Promise.all([
    scanFromURLAsync(uri, ['ean13', 'ean8', 'upc_a', 'itf14']).catch(() => []),
    ocrSupported ? extractTextFromImage(uri).catch(() => [] as string[]) : Promise.resolve([] as string[]),
  ]);
  const summary = lines.length ? summarizeOcr(lines) : EMPTY;
  return { ...summary, gtin: pickGtin(barcodes.map((b) => ({ type: String(b.type), data: b.data }))) };
}
