/**
 * Pure parsing for on-device barcode + Latin OCR output (spec §7.1 step 2):
 * GTIN check-digit validation, model-token extraction, and Hebrew routing (Hebrew labels go to the
 * Stage A vision provider instead of the on-device Latin model).
 */

const HEBREW = /[\u0590-\u05FF]/;

/** GS1 mod-10 check digit for GTIN-8/12/13/14. */
export function isValidGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Normalises UPC-A/EAN-8/EAN-13 to GTIN-14 (zero-padded), the item_cache key form. */
export function toGtin14(code: string): string | null {
  return isValidGtin(code) ? code.padStart(14, '0') : null;
}

/** UPC-E is compressed (not a GTIN as scanned), so it is deliberately not accepted. */
const PRODUCT_BARCODES = new Set(['ean13', 'ean8', 'upc_a', 'itf14']);

export interface BarcodeHit {
  type: string;
  data: string;
}

/** Picks the first scanned product barcode with a valid GTIN (QR/other symbologies ignored). */
export function pickGtin(hits: readonly BarcodeHit[]): string | null {
  for (const h of hits) {
    if (!PRODUCT_BARCODES.has(h.type.toLowerCase())) continue;
    const gtin = toGtin14(h.data.trim());
    if (gtin) return gtin;
  }
  return null;
}

/**
 * OCR often splits a printed model number ("Model JD 1 02B" for JD102B). After the word "Model" / "דגם", short pieces
 * (≤ 3 characters) are joined back together; a piece that is already a full token is left to extractModelTokens.
 */
function spacedModel(line: string): string | null {
  const after = /(?:\bMODEL|\bMOD\.|\bM\/N|דגם)(?:\s*(?:NO|NUMBER|NAME)\b)?[\s.:#]*(.+)$/.exec(line.toUpperCase())?.[1];
  if (!after) return null;
  const pieces: string[] = [];
  for (const p of after.trim().split(/\s+/)) {
    if (p.length > 3 || !/^[A-Z0-9-]+$/.test(p)) break;
    pieces.push(p);
  }
  const joined = pieces.join('');
  return pieces.length > 1 && joined.length >= 4 && joined.length <= 12 && /[A-Z]/.test(joined) && /\d/.test(joined) ? joined : null;
}

/**
 * Model-number-like tokens from label OCR: letters+digits mixes, optionally dashed
 * ("CFI-2016", "WH-1000XM5", "A2968", "SM-S918B"). Pure numbers and plain words are dropped.
 */
export function extractModelTokens(lines: readonly string[]): string[] {
  const out: string[] = lines.flatMap((l) => l.split('\n')).flatMap((l) => spacedModel(l) ?? []);
  for (const line of lines) {
    for (const raw of line.toUpperCase().split(/[\s,;:/()]+/)) {
      const t = raw.replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, '');
      if (t.length < 4 || t.length > 20) continue;
      if (!/[A-Z]/.test(t) || !/\d/.test(t)) continue;
      if (!/^[A-Z0-9][A-Z0-9-]*$/.test(t)) continue;
      if (!out.includes(t)) out.push(t);
    }
  }
  return out;
}

/** Capacities and electrical ratings look like model tokens but identify nothing ("256GB", "230V", "50HZ"). */
const SPEC_TOKEN = /^\d+(-\d+)?(GB|TB|MB|HZ|KHZ|MHZ|GHZ|V|VAC|VDC|W|KW|A|MA|MAH|WH|MM|CM|KG|G|ML|L|K|P|FPS)$/;

/** What the "Model ID detected" tag shows for a label photo: a model number, else the product barcode, else nothing. */
export function detectedModelId(label: { modelTokens: readonly string[]; gtin: string | null } | null): string | null {
  if (!label) return null;
  return label.modelTokens.find((t) => !SPEC_TOKEN.test(t)) ?? label.gtin?.replace(/^0+/, '') ?? null;
}

export interface OcrSummary {
  /** Latin lines (Hebrew-containing lines removed). */
  latinLines: string[];
  modelTokens: string[];
  /** Hebrew text present → route the label to the Stage A vision provider. */
  hebrewDetected: boolean;
  /** Joined text used to match Stage A `ocr_pattern_hint` ("● FROM LABEL"). */
  labelText: string | null;
}

export function summarizeOcr(lines: readonly string[]): OcrSummary {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const hebrewDetected = clean.some((l) => HEBREW.test(l));
  const latinLines = clean.filter((l) => !HEBREW.test(l));
  return {
    latinLines,
    modelTokens: extractModelTokens(latinLines),
    hebrewDetected,
    labelText: latinLines.length ? latinLines.join('\n') : null,
  };
}
