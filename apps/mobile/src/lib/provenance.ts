/**
 * EXIF provenance sidecar (spec §9.2) — extracted BEFORE the WebP re-encode strips EXIF.
 * Pure: callers pass the raw EXIF object from expo-camera (`exif: true`) or the image picker.
 */

export interface ProvenanceSidecar {
  source: 'camera' | 'gallery';
  /** Server-issued 10-minute capture token (camera captures only). */
  capture_token: string | null;
  /** EXIF DateTimeOriginal as ISO-8601 (local time, no zone), or null. */
  date_time_original: string | null;
  has_make_model_focal: boolean;
  /** Seconds between capture and now; null when unknown (no EXIF date and not a live capture). */
  seconds_since_capture: number | null;
  /** Image pixel size equals the device screen (portrait or landscape) — a screenshot signal. */
  matches_screen_resolution: boolean;
}

type Exif = Record<string, unknown> | null | undefined;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** "2026:12:18 14:03:22" → "2026-12-18T14:03:22" (EXIF has no zone). */
export function parseExifDate(raw: unknown): string | null {
  const s = str(raw);
  const m = s?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
}

/** EXIF can nest tags ({Exif}/{TIFF} on iOS); flatten one level, top-level wins. */
function flatten(exif: Exif): Record<string, unknown> {
  if (!exif) return {};
  const out: Record<string, unknown> = {};
  for (const v of Object.values(exif)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) if (!(k2 in out)) out[k2] = v2;
    }
  }
  for (const [k, v] of Object.entries(exif)) if (!(v && typeof v === 'object')) out[k] = v;
  return out;
}

export interface ProvenanceInput {
  source: 'camera' | 'gallery';
  exif: Exif;
  captureToken: string | null;
  /** Wall-clock ms when the shutter fired (camera) — preferred over EXIF for live captures. */
  capturedAtMs: number | null;
  nowMs: number;
  /** Local-time offset in minutes (Date#getTimezoneOffset) used to interpret the zone-less EXIF date. */
  tzOffsetMin: number;
  image: { width: number; height: number };
  screen: { width: number; height: number; scale: number };
}

export function buildProvenance(p: ProvenanceInput): ProvenanceSidecar {
  const e = flatten(p.exif);
  const dto = parseExifDate(e.DateTimeOriginal ?? e.DateTimeDigitized ?? e.DateTime);
  const hasMakeModelFocal = !!str(e.Make) && !!str(e.Model) && num(e.FocalLength) !== null;

  let seconds: number | null = null;
  if (p.capturedAtMs !== null) seconds = (p.nowMs - p.capturedAtMs) / 1000;
  else if (dto) seconds = (p.nowMs - (Date.parse(`${dto}Z`) + p.tzOffsetMin * 60_000)) / 1000;

  const sw = Math.round(p.screen.width * p.screen.scale);
  const sh = Math.round(p.screen.height * p.screen.scale);
  const { width: iw, height: ih } = p.image;
  const matchesScreen = (iw === sw && ih === sh) || (iw === sh && ih === sw);

  return {
    source: p.source,
    capture_token: p.source === 'camera' ? p.captureToken : null,
    date_time_original: dto,
    has_make_model_focal: hasMakeModelFocal,
    seconds_since_capture: seconds === null ? null : Math.max(0, Math.round(seconds)),
    matches_screen_resolution: matchesScreen,
  };
}
