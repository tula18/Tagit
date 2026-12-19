/**
 * R2StorageAdapter (beta/prod, spec §6): one private R2 bucket via the S3 API, signed with aws4fetch.
 *  - createSignedUpload: presigned PUT, X-Amz-Expires=120, allHeaders → content-type AND content-length
 *    are signed, so R2 rejects any other type/size with SignatureDoesNotMatch.
 *  - copy: S3 CopyObject (promotion temp → users/ / public-listings/).
 *  - deletePrefix: ListObjectsV2 (paginated) + per-key DELETE (see ASSUMPTIONS: no DeleteObjects
 *    because it needs Content-MD5, which WebCrypto cannot compute).
 * Never exercised live before Phase 6; unit-tested against recorded S3 XML fixtures.
 */
import { AwsClient } from 'aws4fetch';

import type { SignedUpload, StorageAdapter } from '../types.ts';
import { UPLOAD_URL_TTL_S, assertSafeKey } from '../storageKeys.ts';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
  fetch?: typeof fetch;
  /** Test hook: fixed signing time (aws4fetch format YYYYMMDDTHHMMSSZ). */
  datetime?: string;
}

const xmlUnescape = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Minimal ListObjectsV2 parser: keys + continuation token. */
export function parseListObjectsV2(xml: string): { keys: string[]; nextToken: string | null } {
  const keys = [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => xmlUnescape(m[1]!));
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const token = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)?.[1];
  return { keys, nextToken: truncated && token ? xmlUnescape(token) : null };
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

export class R2StorageAdapter implements StorageAdapter {
  readonly name = 'R2StorageAdapter';
  readonly isMock = false;
  private readonly aws: AwsClient;
  private readonly endpoint: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly cfg: R2Config) {
    this.aws = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      service: 's3',
      region: 'auto',
    });
    this.endpoint = `https://${cfg.accountId}.r2.cloudflarestorage.com/${cfg.bucket}`;
    this.fetchFn = cfg.fetch ?? fetch;
  }

  private url(key: string, query = ''): string {
    return `${this.endpoint}/${encodeKey(key)}${query}`;
  }

  private async send(url: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    const signed = await this.aws.sign(url, { ...init, aws: { datetime: this.cfg.datetime } });
    return this.fetchFn(signed);
  }

  async createSignedUpload(key: string, contentType: 'image/webp', contentLength: number): Promise<SignedUpload> {
    assertSafeKey(key);
    const headers = { 'content-type': contentType, 'content-length': String(contentLength) };
    const signed = await this.aws.sign(this.url(key, `?X-Amz-Expires=${UPLOAD_URL_TTL_S}`), {
      method: 'PUT',
      headers,
      aws: { signQuery: true, allHeaders: true, datetime: this.cfg.datetime },
    });
    return { url: signed.url, method: 'PUT', headers, expiresInSeconds: UPLOAD_URL_TTL_S };
  }

  async signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    assertSafeKey(key);
    const signed = await this.aws.sign(this.url(key, `?X-Amz-Expires=${expiresInSeconds}`), {
      method: 'GET',
      aws: { signQuery: true, datetime: this.cfg.datetime },
    });
    return signed.url;
  }

  async getObject(key: string): Promise<Uint8Array | null> {
    assertSafeKey(key);
    const res = await this.send(this.url(key), { method: 'GET' });
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw new Error(`R2 GET ${key} failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    assertSafeKey(fromKey);
    assertSafeKey(toKey);
    const res = await this.send(this.url(toKey), {
      method: 'PUT',
      headers: { 'x-amz-copy-source': `/${this.cfg.bucket}/${encodeKey(fromKey)}` },
    });
    const body = await res.text();
    // S3 CopyObject can return 200 with an <Error> body.
    if (!res.ok || body.includes('<Error>')) throw new Error(`R2 copy failed (${res.status}): ${body.slice(0, 200)}`);
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertSafeKey(prefix.endsWith('/') ? `${prefix}x` : prefix);
    let removed = 0;
    let token: string | null = null;
    do {
      const q = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' });
      if (token) q.set('continuation-token', token);
      const res = await this.send(`${this.endpoint}?${q}`, { method: 'GET' });
      if (!res.ok) throw new Error(`R2 list failed (${res.status})`);
      const page = parseListObjectsV2(await res.text());
      for (const key of page.keys) {
        const del = await this.send(this.url(key), { method: 'DELETE' });
        await del.body?.cancel();
        if (!del.ok && del.status !== 404) throw new Error(`R2 delete failed (${del.status}) for ${key}`);
        removed++;
      }
      token = page.nextToken;
    } while (token);
    return removed;
  }

  publicUrl(key: string): string {
    return `${this.cfg.publicBaseUrl.replace(/\/$/, '')}/${key}`;
  }
}
