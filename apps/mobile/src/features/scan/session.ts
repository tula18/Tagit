/**
 * The live scan session (Screens 1–3). Every snapped photo is pre-gated, encoded and uploaded
 * immediately (speculative, spec §7.1 steps 1–3); "Get Price" awaits those uploads and calls
 * /scan-identify, the Condition Sheet calls /scan-valuate. Module-level store + useSyncExternalStore
 * so the Scan tab and the Result route share one session without prop drilling.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ScanIdentifyResponse, ScanValuateResponse } from '@tagit/shared/schemas';
import { itemName } from '@tagit/shared/templates';
import { randomUUID } from 'expo-crypto';
import { Dimensions, PixelRatio } from 'react-native';
import { useSyncExternalStore } from 'react';

import { clientProHint } from '@/features/billing/api';
import { ApiError, callFunction } from '@/lib/api';
import { ensureSession } from '@/lib/auth';
import { ensureDeviceRegistered } from '@/lib/integrity';
import { detectedModelId } from '@/lib/ocrParse';
import { buildProvenance, type ProvenanceSidecar } from '@/lib/provenance';
import { type PreparedPhoto, preparePhoto, uploadPhoto } from '@/lib/scanUpload';
import { getSupabase } from '@/lib/supabase';
import { getProviders } from '@/providers';

import { dhashHex, type Slot } from './scanLogic';

export type ValuateResult = ScanValuateResponse & {
  badge: { eligible: boolean; failed: string[] };
  marketBlocked: boolean;
};

interface PhotoEntry {
  uri: string;
  /** Re-encoded upload copy (WebP, no EXIF/GPS) — the only file shared outside the app. */
  cleanUri?: string;
  source: 'camera' | 'gallery';
  /** Model number or barcode read on-device from the label photo ("Model ID detected" tag). */
  modelId?: string | null;
  /** On-device checks + upload copy; kept so the photo can be uploaded again under a new scan id. */
  prepared: Promise<PreparedPhoto>;
  onFail: (e: unknown) => void;
  /** Resolves to the prepared photo once uploaded; rejects with PregateRejectedError etc. */
  upload: Promise<PreparedPhoto>;
  provenance: ProvenanceSidecar;
}

export interface ScanSession {
  scanId: string;
  photos: Partial<Record<Slot, PhotoEntry>>;
  identify: ScanIdentifyResponse | null;
  valuate: ValuateResult | null;
  saved: boolean;
  /** Why identifying takes long: a stronger model is checking the item, or it is just slow. */
  waitHint: 'closer_look' | 'slow' | null;
  /** Photo search corrected the name after the question sheet opened. */
  nameCorrected: boolean;
  /** Last valuation's quota (kept across resets so the HUD can show a used guest scan). */
  lastQuota: ScanValuateResponse['quota'] | null;
}

/** Server limit (MAX_UPLOAD_URLS_PER_SCAN in upload-url). */
const MAX_UPLOADS_PER_SCAN = 3;
/** /scan-identify refusals sent before the scan id is taken: the same id can be tried again. */
const ID_STILL_FREE = ['QUOTA_EXHAUSTED', 'RATE_LIMITED', 'PRO_DEVICE_LIMIT'];
/** For the current scan id: uploads started, and whether /scan-identify has taken it. */
let uploads = 0;
let spent = false;

let session: ScanSession = fresh(null);
let captureToken: Promise<string | null> = Promise.resolve(null);
const listeners = new Set<() => void>();

function newScanId(): string {
  uploads = 0;
  spent = false;
  return randomUUID();
}

function fresh(lastQuota: ScanSession['lastQuota']): ScanSession {
  return { scanId: newScanId(), photos: {}, identify: null, valuate: null, saved: false, waitHint: null, nameCorrected: false, lastQuota };
}

function set(patch: Partial<ScanSession>) {
  session = { ...session, ...patch };
  listeners.forEach((l) => l());
}

export function useScanSession(): ScanSession {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => session,
  );
}

export const getScanSession = () => session;

/** Session + device registration + a fresh capture token (camera provenance, §9.2). */
export async function prepareScanning(): Promise<void> {
  await ensureSession();
  void ensureDeviceRegistered().catch((e: unknown) => getProviders().telemetry.captureException(e, { where: 'register' }));
  captureToken = callFunction<{ nonce: string }>('attestation-challenge', { purpose: 'capture' })
    .then((r) => r.nonce)
    .catch(() => null);
}

export function resetScan(): void {
  set(fresh(session.lastQuota));
  void prepareScanning().catch(() => undefined);
}

function patchPhoto(slot: Slot, uri: string, extra: Partial<PhotoEntry>) {
  const cur = session.photos[slot];
  if (cur?.uri === uri) set({ photos: { ...session.photos, [slot]: { ...cur, ...extra } } });
}

type PendingPhoto = Omit<PhotoEntry, 'upload'>;

/** Uploads a photo into the current scan. Only the photo's latest upload reports a failure. */
function send(slot: Slot, photo: PendingPhoto): PhotoEntry {
  const { scanId } = session;
  uploads += 1;
  const upload = (async () => {
    const prepared = await photo.prepared;
    if (session.scanId !== scanId) return prepared; // moved to a new scan meanwhile: that one has its own upload
    await uploadPhoto(scanId, prepared);
    patchPhoto(slot, photo.uri, { cleanUri: prepared.webpUri });
    return prepared;
  })();
  upload.catch((e: unknown) => {
    if (session.photos[slot]?.upload === upload) photo.onFail(e);
  });
  return { ...photo, upload };
}

/**
 * The server takes 3 uploads per scan id and identifies each id once, so a retake can need a new id.
 * The kept photos are uploaded again under it (already prepared, so no second pre-gate or OCR).
 */
function moveToNewScan(replacing?: Slot) {
  const kept = (Object.entries(session.photos) as [Slot, PhotoEntry][]).filter(([slot]) => slot !== replacing);
  set({ scanId: newScanId() });
  set({ photos: Object.fromEntries(kept.map(([slot, photo]) => [slot, send(slot, photo)])) });
}

/** Starts pre-gate → encode → upload for one slot right away. `onFail`: the photo could not be used or uploaded. */
export function addPhoto(
  slot: Slot,
  p: { uri: string; width: number; height: number; exif?: Record<string, unknown> | null; source: 'camera' | 'gallery'; capturedAtMs: number | null },
  onFail: (e: unknown) => void,
) {
  if (spent || uploads >= MAX_UPLOADS_PER_SCAN) moveToNewScan(slot);
  const prepared = preparePhoto(slot, p.uri, p.width, p.height).then((photo) => {
    const modelId = detectedModelId(photo.label);
    if (modelId) patchPhoto(slot, p.uri, { modelId });
    return photo;
  });
  const screen = Dimensions.get('screen');
  const provenance = buildProvenance({
    source: p.source,
    exif: p.exif,
    captureToken: null, // filled when identify is sent (token fetched in the background)
    capturedAtMs: p.capturedAtMs,
    nowMs: Date.now(),
    tzOffsetMin: new Date().getTimezoneOffset(),
    image: { width: p.width, height: p.height },
    screen: { width: screen.width, height: screen.height, scale: PixelRatio.get() },
  });
  const entry = send(slot, { uri: p.uri, source: p.source, prepared, provenance, onFail });
  set({ photos: { ...session.photos, [slot]: entry }, identify: null, valuate: null });
}

const GUEST_USED: ScanSession['lastQuota'] = { source: 'guest', tier: 'lite', charged: true };
export const GUEST_USED_KEY = 'tagit.guestScanUsed';

/** The guest scan is once per device, so the HUD must not offer "1 free" again after a restart. Label only: the server decides. */
export async function restoreGuestUsed(): Promise<void> {
  const used = await AsyncStorage.getItem(GUEST_USED_KEY).catch(() => null);
  if (used === '1' && !session.lastQuota) set({ lastQuota: GUEST_USED });
}
void restoreGuestUsed();

/** Server said the free scans are gone (402): reflect it in the HUD until a paid source exists. */
export function markQuotaExhausted() {
  set({ lastQuota: GUEST_USED });
}

/** Account changed (sign-in / link / sign-out / delete): the last scan's quota belonged to the old account. */
export function clearLastQuota() {
  set({ lastQuota: null });
  void AsyncStorage.removeItem(GUEST_USED_KEY).catch(() => undefined);
}

export function removePhoto(slot: Slot) {
  const photos = { ...session.photos };
  delete photos[slot];
  set({ photos, identify: null, valuate: null });
}

const HINT_POLL_MS = 1000;
const SLOW_AFTER_MS = 12_000;

/** True once the server has moved this scan to the stronger model (it marks the user's own scan row). */
async function isEscalated(scanId: string): Promise<boolean> {
  try {
    const { data } = await getSupabase().from('scans').select('model_versions').eq('id', scanId).maybeSingle();
    return (data?.model_versions as { escalated?: boolean } | null)?.escalated === true;
  } catch {
    return false; // only a hint: never disturbs the scan
  }
}

/** Sets `waitHint` while /scan-identify runs. Returns the function that stops it and clears the hint. */
function watchWait(scanId: string): () => void {
  let done = false;
  let timer: ReturnType<typeof setTimeout>;
  const started = Date.now();
  const check = async () => {
    const closer = await isEscalated(scanId);
    if (done || session.scanId !== scanId) return;
    if (closer) return set({ waitHint: 'closer_look' });
    if (!session.waitHint && Date.now() - started >= SLOW_AFTER_MS) set({ waitHint: 'slow' });
    timer = setTimeout(() => void check(), HINT_POLL_MS);
  };
  timer = setTimeout(() => void check(), HINT_POLL_MS);
  return () => {
    done = true;
    clearTimeout(timer);
    if (session.waitHint) set({ waitHint: null });
  };
}

const NAME_WATCH_MS = 30_000;

/** The scan's name once it has prices (it cannot change by itself after that), else null. */
async function finalName(scanId: string): Promise<{ brand: string | null; model: string | null; variant: string | null } | null> {
  try {
    const { data } = await getSupabase().from('scans').select('stage_a_json, comps_key:comps_json->>key').eq('id', scanId).maybeSingle();
    return data?.comps_key ? (data.stage_a_json as { brand: string | null; model: string | null; variant: string | null } | null) : null;
  } catch {
    return null; // offline for a moment: the result screen shows the final name anyway
  }
}

let stopNameWatch: () => void = () => undefined;

/**
 * Photo search runs while the user answers and can correct a misread name. The server saves the final name before
 * the prices, so once the scan has prices its name is final. The old name stays available under "Not right?".
 */
function watchName(identify: ScanIdentifyResponse): void {
  stopNameWatch();
  let done = false;
  let timer: ReturnType<typeof setTimeout>;
  const started = Date.now();
  stopNameWatch = () => {
    done = true;
    clearTimeout(timer);
  };
  const again = () => {
    if (Date.now() - started < NAME_WATCH_MS) timer = setTimeout(() => void check(), HINT_POLL_MS);
  };
  const check = async () => {
    const final = await finalName(identify.scanId);
    if (done || session.identify !== identify) return;
    if (!final) return again();
    const { item } = identify;
    const { brand, model, variant } = final;
    if (!brand || !model || (brand === item.brand && model === item.model && variant === item.variant)) return;
    const title = { en: itemName({ brand, model, variant, fallbackName: item.title }, 'en'), he: itemName({ brand, model, variant, fallbackName: item.title }, 'he') };
    const alternates = [{ label: item.title.en, confidence: item.idConfidence }];
    set({ identify: { ...identify, item: { ...item, brand, model, variant, title, alternates, needsModelConfirmation: false } }, nameCorrected: true });
  };
  again();
}

export async function identifyScan(locale: 'he' | 'en'): Promise<ScanIdentifyResponse> {
  // Unchanged photos of an identified scan keep their id: the server answers those from its first result.
  if (spent && !session.identify) moveToNewScan();
  const slots = (['front', 'detail', 'label'] as const).filter((s) => session.photos[s]);
  const ready = await Promise.all(slots.map((s) => session.photos[s]!.upload));
  const front = ready[0]!;
  const label = ready.find((r) => r.slot === 'label')?.label ?? null;
  const ocrText = [label?.labelText, ...ready.filter((r) => r.slot !== 'label').map((r) => r.label?.labelText)].filter(Boolean).join('\n') || null;
  const token = session.photos.front!.source === 'camera' ? await captureToken : null;
  const p = session.photos.front!.provenance;
  const { scanId } = session;
  spent = true;
  const stopWatching = watchWait(scanId);
  const res = await callFunction<ScanIdentifyResponse>(
    'scan-identify',
    {
      scan_id: scanId,
      slots,
      dhash: dhashHex(front.pregate.dhash),
      provenance: { ...p, capture_token: p.source === 'camera' ? token : null },
      ocr_text: ocrText ? ocrText.slice(0, 2000) : null,
      barcode_gtin: label?.gtin ?? null,
      locale,
      client_pro: await clientProHint(),
    },
    { attest: true },
  ).catch((e: unknown) => {
    if (e instanceof ApiError && ID_STILL_FREE.includes(e.code) && session.scanId === scanId) spent = false;
    throw e;
  }).finally(stopWatching);
  set({ identify: res, nameCorrected: false });
  if (res.status === 'awaiting_answers') watchName(res);
  return res;
}

export async function valuateScan(answers: [string, string, string], confirmLabel?: string | null): Promise<ValuateResult> {
  stopNameWatch(); // the result brings the final name itself
  const scanId = session.identify?.scanId ?? session.scanId;
  const res = await callFunction<ValuateResult>('scan-valuate', { scan_id: scanId, answers, confirm_label: confirmLabel ?? null }, { attest: true });
  set({ valuate: res, lastQuota: res.quota });
  if (res.quota?.source === 'guest' && res.quota.charged) void AsyncStorage.setItem(GUEST_USED_KEY, '1').catch(() => undefined);
  return res;
}

export async function saveScan(): Promise<void> {
  const scanId = session.valuate?.scanId;
  if (!scanId) return;
  await callFunction('scan-save', { scan_id: scanId });
  set({ saved: true });
}
