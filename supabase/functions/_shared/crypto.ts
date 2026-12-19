/** Small WebCrypto helpers shared by Edge Functions (no Node crypto needed outside the vendored App Attest code). */

const enc = new TextEncoder();

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return toHex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

export function base64UrlEncode(data: string | Uint8Array | ArrayBuffer): string {
  const bytes = typeof data === 'string' ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Standard (non-URL) base64, e.g. inline image bytes for a vision API. */
export function base64Encode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64Decode(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** PEM (PKCS#8) → DER bytes. */
export function pemToDer(pem: string): Uint8Array {
  return base64Decode(pem.replace(/-----(BEGIN|END)[^-]+-----/g, '').replace(/\s+/g, ''));
}

/** Random URL-safe token (default 32 bytes = 256 bits). */
export function randomToken(bytes = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

/**
 * Signs a compact JWT. RS256 (Google service accounts) or ES256 (Apple P8 keys; WebCrypto already
 * returns the raw r||s signature JWS expects).
 */
export async function signJwt(
  alg: 'RS256' | 'ES256',
  privateKeyPem: string,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(privateKeyPem) as BufferSource,
    alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const input = `${base64UrlEncode(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${base64UrlEncode(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign(
    alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5' } : { name: 'ECDSA', hash: 'SHA-256' },
    key,
    enc.encode(input),
  );
  return `${input}.${base64UrlEncode(sig)}`;
}

/** spec §9.1: device_key = sha256(DEVICE_KEY_PEPPER || platform || stable_local_id), server-side only. */
export function deviceKey(pepper: string, platform: 'ios' | 'android', stableLocalId: string): Promise<string> {
  return sha256Hex(`${pepper}${platform}${stableLocalId}`);
}
