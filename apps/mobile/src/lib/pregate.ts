/**
 * On-device pre-gates (spec §7.1 step 1, §9.2), $0 server cost:
 *  - 64×64 Laplacian blur (< 60 → BLURRY), luminance (< 35 or > 60% dark → TOO_DARK, > 235 → TOO_BRIGHT)
 *  - 9×8 dHash (signed 64-bit, sent as a decimal string)
 *  - EXIF provenance sidecar (built from the capture's EXIF before the WebP re-encode strips it)
 *  - Resize ≤ 1024px WebP q=0.7 for upload (the re-encode strips EXIF)
 * The math lives in @tagit/shared/image (pure, unit-tested); this file only does native decode/resize.
 */
import { analyzeGray, rgbaToGray } from '@tagit/shared/image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import UPNG from 'upng-js';

export const ANALYSIS_SIZE = 64;
export const UPLOAD_MAX_EDGE = 1024;
export const UPLOAD_QUALITY = 0.7;
/** Server hard limit (spec §6.2): 600 KB. */
export const MAX_UPLOAD_BYTES = 614_400;

export interface PregateResult {
  verdict: 'OK' | 'BLURRY' | 'TOO_DARK' | 'TOO_BRIGHT';
  laplacianVar: number;
  luma: number;
  darkShare: number;
  /** Signed int64 as a decimal string (JSON-safe; matches photo_hashes.dhash). */
  dhash: string;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Decodes a PNG (base64) into 8-bit grayscale. */
export function pngBase64ToGray(b64: string): { gray: Uint8Array; width: number; height: number } {
  const bytes = base64ToBytes(b64);
  const img = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const rgba = new Uint8Array(UPNG.toRGBA8(img)[0]!);
  return { gray: rgbaToGray(rgba, img.width, img.height), width: img.width, height: img.height };
}

/** Runs the blur/luma/dHash gates on a 64×64 thumbnail of the photo. */
export async function analyzePhoto(uri: string): Promise<PregateResult> {
  const ref = await ImageManipulator.manipulate(uri).resize({ width: ANALYSIS_SIZE, height: ANALYSIS_SIZE }).renderAsync();
  const thumb = await ref.saveAsync({ format: SaveFormat.PNG, base64: true });
  const { gray, width, height } = pngBase64ToGray(thumb.base64!);
  const r = analyzeGray(gray, width, height);
  return { verdict: r.verdict, laplacianVar: r.laplacianVar, luma: r.luma, darkShare: r.darkShare, dhash: r.dhash.toString() };
}

/** Longest edge ≤ 1024px, WebP q=0.7, EXIF stripped by the re-encode. */
export function uploadResize(width: number, height: number): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= UPLOAD_MAX_EDGE) return null;
  return width >= height ? { width: UPLOAD_MAX_EDGE } : { height: UPLOAD_MAX_EDGE };
}

export async function encodeForUpload(uri: string, width: number, height: number): Promise<{ uri: string; width: number; height: number }> {
  const ctx = ImageManipulator.manipulate(uri);
  const size = uploadResize(width, height);
  if (size) ctx.resize(size);
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.WEBP, compress: UPLOAD_QUALITY });
  return { uri: out.uri, width: out.width, height: out.height };
}
