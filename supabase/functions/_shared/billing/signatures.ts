/**
 * Webhook / callback signature verification (spec §8.2, §8.3). Pure WebCrypto, shared by the real and
 * dev adapters so the exact same parsing + comparison code runs in every environment:
 *   - RevenueCat: `X-RevenueCat-Webhook-Signature: t=<unix>,v1=<hex>` = HMAC-SHA256(secret, "<t>.<raw_body>"),
 *     constant-time compare, |now − t| ≤ 300 s.
 *   - AdMob SSV: ECDSA P-256 / SHA-256 over the raw query string before `&signature=`; the signature is
 *     URL-safe base64 ASN.1 DER, converted to IEEE P1363 (r‖s) for WebCrypto. Dev callbacks are
 *     HMAC-SHA256(DEV_SSV_SIGNING_SECRET) over the same bytes (MockAdAdapter, APP_ENV=dev only).
 */
import { base64Decode, base64UrlEncode, toHex } from '../crypto.ts';
import type { WebhookVerification } from '../providers/types.ts';

const enc = new TextEncoder();
export const RC_MAX_SKEW_S = 300;

/** Constant-time string comparison (length leak only). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmac(secret: string, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data as BufferSource));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function parseRcSignatureHeader(header: string | null): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't' && v && /^\d{1,12}$/.test(v)) t = Number(v);
    else if (k === 'v1' && v && /^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase());
  }
  return t !== null && v1.length ? { t, v1 } : null;
}

export async function signRcWebhook(secret: string, rawBody: Uint8Array, t: number): Promise<string> {
  return `t=${t},v1=${toHex(await hmac(secret, concat(enc.encode(`${t}.`), rawBody)))}`;
}

export async function verifyRcWebhook(secret: string, rawBody: Uint8Array, header: string | null, nowMs: number): Promise<WebhookVerification> {
  if (!secret) return { valid: false, reason: 'bad_signature' };
  const parsed = parseRcSignatureHeader(header);
  if (!parsed) return { valid: false, reason: 'malformed' };
  if (Math.abs(nowMs / 1000 - parsed.t) > RC_MAX_SKEW_S) return { valid: false, reason: 'stale_timestamp' };
  const want = toHex(await hmac(secret, concat(enc.encode(`${parsed.t}.`), rawBody)));
  // Compare against every v1 (secret rotation sends several); never short-circuit on the first match.
  let ok = false;
  for (const v of parsed.v1) ok = timingSafeEqual(v, want) || ok;
  return ok ? { valid: true } : { valid: false, reason: 'bad_signature' };
}

// ── AdMob SSV ───────────────────────────────────────────────────────────────────────────────────

export interface SsvQuery {
  /** Exact bytes that were signed: the raw query up to (not including) `&signature=`. */
  message: string;
  signature: string;
  keyId: string;
  params: URLSearchParams;
}

/** Splits the RAW query (no leading '?'); Google always puts signature then key_id last. */
export function parseSsvQuery(rawQuery: string): SsvQuery | null {
  const q = rawQuery.replace(/^\?/, '');
  const idx = q.indexOf('&signature=');
  if (idx <= 0) return null;
  const message = q.slice(0, idx);
  const tail = new URLSearchParams(q.slice(idx + 1));
  const signature = tail.get('signature');
  const keyId = tail.get('key_id');
  if (!signature || !keyId) return null;
  return { message, signature, keyId, params: new URLSearchParams(message) };
}

/** ASN.1 DER ECDSA signature → IEEE P1363 r‖s (32 bytes each for P-256). */
export function derToP1363(der: Uint8Array, size = 32): Uint8Array {
  let i = 0;
  if (der[i++] !== 0x30) throw new Error('not a DER sequence');
  let len = der[i++]!;
  if (len & 0x80) i += len & 0x7f; // long-form length (never for P-256, tolerated)
  const readInt = (): Uint8Array => {
    if (der[i++] !== 0x02) throw new Error('expected DER integer');
    len = der[i++]!;
    let v = der.slice(i, i + len);
    i += len;
    while (v.length > size && v[0] === 0) v = v.slice(1); // strip sign padding
    if (v.length > size) throw new Error('integer too long');
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  return concat(r, s);
}

/** IEEE P1363 r‖s → DER (used by tests to build Google-shaped fixtures). */
export function p1363ToDer(sig: Uint8Array): Uint8Array {
  const half = sig.length / 2;
  const int = (b: Uint8Array) => {
    let v = b;
    while (v.length > 1 && v[0] === 0 && !(v[1]! & 0x80)) v = v.slice(1);
    if (v[0]! & 0x80) v = concat(new Uint8Array([0]), v);
    return concat(new Uint8Array([0x02, v.length]), v);
  };
  const body = concat(int(sig.slice(0, half)), int(sig.slice(half)));
  return concat(new Uint8Array([0x30, body.length]), body);
}

export interface GoogleVerifierKey {
  keyId: number | string;
  /** Base64 SubjectPublicKeyInfo (Google's `base64` field). */
  base64: string;
}

export async function verifyEcdsaSsv(q: SsvQuery, keys: GoogleVerifierKey[]): Promise<boolean> {
  const k = keys.find((x) => String(x.keyId) === q.keyId);
  if (!k) return false;
  try {
    const key = await crypto.subtle.importKey('spki', base64Decode(k.base64) as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const sig = derToP1363(base64Decode(q.signature));
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig as BufferSource, enc.encode(q.message) as BufferSource);
  } catch {
    return false;
  }
}

export const DEV_SSV_KEY_ID = 'dev';

export async function signDevSsv(secret: string, message: string): Promise<string> {
  return `${message}&signature=${base64UrlEncode(await hmac(secret, enc.encode(message)))}&key_id=${DEV_SSV_KEY_ID}`;
}

export async function verifyDevSsv(secret: string, q: SsvQuery): Promise<boolean> {
  if (!secret || q.keyId !== DEV_SSV_KEY_ID) return false;
  return timingSafeEqual(q.signature, base64UrlEncode(await hmac(secret, enc.encode(q.message))));
}
