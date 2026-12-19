/**
 * The live scan session (Screens 1–3). Every snapped photo is pre-gated, encoded and uploaded
 * immediately (speculative, spec §7.1 steps 1–3); "Get Price" awaits those uploads and calls
 * /scan-identify, the Condition Sheet calls /scan-valuate. Module-level store + useSyncExternalStore
 * so the Scan tab and the Result route share one session without prop drilling.
 */
import type { ScanIdentifyResponse, ScanValuateResponse } from '@tagit/shared/schemas';
import { randomUUID } from 'expo-crypto';
import { Dimensions, PixelRatio } from 'react-native';
import { useSyncExternalStore } from 'react';

import { clientProHint } from '@/features/billing/api';
import { callFunction } from '@/lib/api';
import { ensureSession } from '@/lib/auth';
import { ensureDeviceRegistered } from '@/lib/integrity';
import { buildProvenance, type ProvenanceSidecar } from '@/lib/provenance';
import { type PreparedPhoto, preparePhoto, uploadPhoto } from '@/lib/scanUpload';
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
  /** Last valuation's quota (kept across resets so the HUD can show a used guest scan). */
  lastQuota: ScanValuateResponse['quota'] | null;
}

let session: ScanSession = fresh(null);
let captureToken: Promise<string | null> = Promise.resolve(null);
const listeners = new Set<() => void>();

function fresh(lastQuota: ScanSession['lastQuota']): ScanSession {
  return { scanId: randomUUID(), photos: {}, identify: null, valuate: null, saved: false, lastQuota };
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

/** Starts pre-gate → encode → upload for one slot right away. */
export function addPhoto(slot: Slot, p: { uri: string; width: number; height: number; exif?: Record<string, unknown> | null; source: 'camera' | 'gallery'; capturedAtMs: number | null }) {
  const { scanId } = session;
  const upload = (async () => {
    const prepared = await preparePhoto(slot, p.uri, p.width, p.height);
    await uploadPhoto(scanId, prepared);
    const cur = session.photos[slot];
    if (session.scanId === scanId && cur?.uri === p.uri) set({ photos: { ...session.photos, [slot]: { ...cur, cleanUri: prepared.webpUri } } });
    return prepared;
  })();
  upload.catch(() => undefined); // surfaced when awaited by identify / the tray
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
  set({ photos: { ...session.photos, [slot]: { uri: p.uri, source: p.source, upload, provenance } }, identify: null, valuate: null });
}

/** Server said the free scans are gone (402): reflect it in the HUD until a paid source exists. */
export function markQuotaExhausted() {
  set({ lastQuota: { source: 'guest', tier: 'lite', charged: true } });
}

/** Account changed (sign-in / link / sign-out / delete): the last scan's quota belonged to the old account. */
export function clearLastQuota() {
  set({ lastQuota: null });
}

export function removePhoto(slot: Slot) {
  const photos = { ...session.photos };
  delete photos[slot];
  set({ photos, identify: null, valuate: null });
}

export async function identifyScan(locale: 'he' | 'en'): Promise<ScanIdentifyResponse> {
  const slots = (['front', 'detail', 'label'] as const).filter((s) => session.photos[s]);
  const ready = await Promise.all(slots.map((s) => session.photos[s]!.upload));
  const front = ready[0]!;
  const label = ready.find((r) => r.slot === 'label')?.label ?? null;
  const ocrText = [label?.labelText, ...ready.filter((r) => r.slot !== 'label').map((r) => r.label?.labelText)].filter(Boolean).join('\n') || null;
  const token = session.photos.front!.source === 'camera' ? await captureToken : null;
  const p = session.photos.front!.provenance;
  const res = await callFunction<ScanIdentifyResponse>(
    'scan-identify',
    {
      scan_id: session.scanId,
      slots,
      dhash: dhashHex(front.pregate.dhash),
      provenance: { ...p, capture_token: p.source === 'camera' ? token : null },
      ocr_text: ocrText ? ocrText.slice(0, 2000) : null,
      barcode_gtin: label?.gtin ?? null,
      locale,
      client_pro: await clientProHint(),
    },
    { attest: true },
  );
  set({ identify: res });
  return res;
}

export async function valuateScan(answers: [string, string, string], confirmLabel?: string | null): Promise<ValuateResult> {
  const scanId = session.identify?.scanId ?? session.scanId;
  const res = await callFunction<ValuateResult>('scan-valuate', { scan_id: scanId, answers, confirm_label: confirmLabel ?? null }, { attest: true });
  set({ valuate: res, lastQuota: res.quota });
  return res;
}

export async function saveScan(): Promise<void> {
  const scanId = session.valuate?.scanId;
  if (!scanId) return;
  await callFunction('scan-save', { scan_id: scanId });
  set({ saved: true });
}
