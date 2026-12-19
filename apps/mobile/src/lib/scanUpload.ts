/**
 * Speculative per-photo pipeline (spec §7.1 steps 1–3): pre-gate → OCR (label step) → WebP encode →
 * sha256 → POST /upload-url → PUT via StorageAdapter. Phase 3's Scan screen fires this the moment
 * each photo is snapped, then calls /scan-identify with the returned keys + provenance sidecars.
 */
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';

import { getProviders } from '@/providers';

import { callFunction } from './api';
import { type LabelReadResult, readLabel } from './ocr';
import { MAX_UPLOAD_BYTES, type PregateResult, analyzePhoto, encodeForUpload } from './pregate';

export type ScanSlot = 'front' | 'detail' | 'label';

export interface UploadUrlResponse {
  key: string;
  upload: { url: string; method: 'PUT'; headers: Record<string, string> };
  expires_in: number;
}

export interface PreparedPhoto {
  slot: ScanSlot;
  pregate: PregateResult;
  label: LabelReadResult | null;
  webpUri: string;
  contentLength: number;
  sha256Hex: string;
}

export class PregateRejectedError extends Error {
  constructor(readonly verdict: PregateResult['verdict']) {
    super(`photo rejected on device: ${verdict}`);
    this.name = 'PregateRejectedError';
  }
}

export const toHex = (buf: ArrayBuffer): string => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Runs every on-device gate; throws PregateRejectedError so bad photos never cost an upload or API call. */
export async function preparePhoto(slot: ScanSlot, uri: string, width: number, height: number): Promise<PreparedPhoto> {
  const pregate = await analyzePhoto(uri);
  if (pregate.verdict !== 'OK') throw new PregateRejectedError(pregate.verdict);
  const [label, webp] = await Promise.all([slot === 'label' ? readLabel(uri) : Promise.resolve(null), encodeForUpload(uri, width, height)]);
  const bytes = await new File(webp.uri).bytes();
  // Not expected at 1024px / q0.7; the server would reject it anyway (600 KB cap), so fail before any request.
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error(`UPLOAD_TOO_LARGE: ${bytes.byteLength} bytes`);
  const sha256Hex = toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  return { slot, pregate, label, webpUri: webp.uri, contentLength: bytes.byteLength, sha256Hex };
}

/** Requests a signed URL (attested) and uploads through the StorageAdapter. Returns the storage key. */
export async function uploadPhoto(scanId: string, photo: PreparedPhoto): Promise<string> {
  const res = await callFunction<UploadUrlResponse>(
    'upload-url',
    { scan_id: scanId, slot: photo.slot, content_length: photo.contentLength, sha256_hex: photo.sha256Hex },
    { attest: true },
  );
  await getProviders().storage.uploadToSignedUrl(res.upload, photo.webpUri);
  return res.key;
}
