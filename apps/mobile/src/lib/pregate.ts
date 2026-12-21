/**
 * On-device pre-gates (spec §7.1 step 1, §9.2), $0 server cost:
 *  - 64×64 Laplacian blur (< 60 → BLURRY), luminance (< 35 or > 60% dark → TOO_DARK, > 235 → TOO_BRIGHT)
 *  - 9×8 dHash (signed 64-bit, sent as a decimal string)
 *  - EXIF provenance sidecar (built from the capture's EXIF before the WebP re-encode strips it)
 *  - Resize ≤ 1600px WebP q=0.8 for upload (the re-encode strips EXIF); lower quality steps if over the 600 KB cap
 * The math lives in @tagit/shared/image (pure, unit-tested); this file only does native decode/resize.
 */
import { analyzeGray, rgbaToGray } from '@tagit/shared/image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import UPNG from 'upng-js';

export const ANALYSIS_SIZE = 64;
// Owner decision 2026-12-21: 1600px (was the spec's 1024) so small label text stays readable to the vision model.
export const UPLOAD_MAX_EDGE = 1600;
export const UPLOAD_QUALITY = 0.8;
/** Tried in order when a detailed photo comes out over MAX_UPLOAD_BYTES. */
export const UPLOAD_QUALITY_STEPS = [UPLOAD_QUALITY, 0.65, 0.5, 0.35];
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

/** Longest edge ≤ UPLOAD_MAX_EDGE, never upscales. */
export function uploadResize(width: number, height: number): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= UPLOAD_MAX_EDGE) return null;
  return width >= height ? { width: UPLOAD_MAX_EDGE } : { height: UPLOAD_MAX_EDGE };
}

export async function encodeForUpload(
  uri: string,
  width: number,
  height: number,
  quality = UPLOAD_QUALITY,
): Promise<{ uri: string; width: number; height: number }> {
  const ctx = ImageManipulator.manipulate(uri);
  const size = uploadResize(width, height);
  if (size) ctx.resize(size);
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.WEBP, compress: quality });
  return { uri: out.uri, width: out.width, height: out.height };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the whole photo sits on screen when a preview of `view` shows it scaled to FILL (cover, centred): the parts
 * outside `view` are off-screen. Same coordinate space as `view`.
 */
export function coverBox(img: { width: number; height: number }, view: Rect): Rect {
  const scale = Math.max(view.width / img.width, view.height / img.height);
  const width = img.width * scale;
  const height = img.height * scale;
  return { x: view.x + (view.width - width) / 2, y: view.y + (view.height - height) / 2, width, height };
}

/**
 * Maps the on-screen corner-mark frame onto the captured photo. `box` is where the camera preview sits (same
 * coordinate space as `frame`); the preview shows the whole photo, so it scales linearly. Clamped to the image,
 * whole pixels; null when there is nothing sensible to crop.
 */
export function frameCrop(
  photo: { width: number; height: number },
  box: Rect,
  frame: Rect,
): { originX: number; originY: number; width: number; height: number } | null {
  if (!(photo.width > 0 && photo.height > 0 && box.width > 0 && box.height > 0 && frame.width > 0 && frame.height > 0)) return null;
  const sx = photo.width / box.width;
  const sy = photo.height / box.height;
  const x0 = Math.max(0, Math.round((frame.x - box.x) * sx));
  const y0 = Math.max(0, Math.round((frame.y - box.y) * sy));
  const x1 = Math.min(photo.width, Math.round((frame.x - box.x + frame.width) * sx));
  const y1 = Math.min(photo.height, Math.round((frame.y - box.y + frame.height) * sy));
  if (x1 - x0 < 64 || y1 - y0 < 64) return null;
  if (x0 === 0 && y0 === 0 && x1 === photo.width && y1 === photo.height) return null;
  return { originX: x0, originY: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Crops a capture to the corner-mark frame (high-quality JPEG, so pre-gates and the WebP upload see the framed shot).
 * Sizes come from the decoded, upright image: takePictureAsync can report pre-rotation (sideways) dimensions.
 */
export async function cropToFrame(uri: string, view: Rect, frame: Rect): Promise<{ uri: string; width: number; height: number } | null> {
  const upright = await ImageManipulator.manipulate(uri).renderAsync();
  const img = { width: upright.width, height: upright.height };
  const crop = frameCrop(img, coverBox(img, view), frame);
  if (!crop) return null;
  const ref = await ImageManipulator.manipulate(uri).crop(crop).renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
  return { uri: out.uri, width: out.width, height: out.height };
}
