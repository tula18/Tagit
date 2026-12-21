/**
 * StorageAdapter contract on the Supabase Storage REST API (service role). Shared by:
 *  - LocalStorageAdapter (APP_ENV=dev): LOCAL Supabase Storage, buckets dev-* (mock tier)
 *  - SupabaseStorageAdapter (APP_ENV=staging only): Supabase CLOUD Storage, buckets stg-*
 * beta/prod never use this: Cloudflare R2 is mandatory there.
 * Key prefixes map to buckets (temp-scans/ users/ public-listings/). Size (600 KiB) and type (image/webp)
 * are enforced by the bucket config, mirroring R2's signed content-type/content-length lock.
 */
import type { SignedUpload, StorageAdapter } from './types.ts';
import { UPLOAD_URL_TTL_S, assertSafeKey } from './storageKeys.ts';

export type BucketMap = Readonly<Record<'temp-scans' | 'users' | 'public-listings', string>>;

export interface StorageApiConfig {
  /** Base URL the Edge Function itself uses (inside Docker: http://kong:8000). */
  internalUrl: string;
  /** Base URL handed to the app (host machine: http://127.0.0.1:54321; Android rewrites to 10.0.2.2). */
  publicUrl: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
}

export const DEV_BUCKETS: BucketMap = { 'temp-scans': 'dev-temp-scans', users: 'dev-users', 'public-listings': 'dev-public-listings' };
export const STAGING_BUCKETS: BucketMap = { 'temp-scans': 'stg-temp-scans', users: 'stg-users', 'public-listings': 'stg-public-listings' };

/** "temp-scans/u/s/front.webp" → { bucket: "dev-temp-scans", path: "u/s/front.webp" } */
export function splitKey(key: string, buckets: BucketMap = DEV_BUCKETS): { bucket: string; path: string } {
  const i = key.indexOf('/');
  const bucket = (buckets as Record<string, string>)[key.slice(0, i)];
  if (i < 0 || !bucket) throw new Error(`unknown storage prefix: ${key}`);
  return { bucket, path: key.slice(i + 1) };
}

interface ListItem {
  name: string;
  id: string | null;
  created_at: string | null;
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export abstract class SupabaseStorageApiAdapter implements StorageAdapter {
  abstract readonly name: string;
  abstract readonly isMock: boolean;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly cfg: StorageApiConfig, readonly buckets: BucketMap) {
    this.fetchFn = cfg.fetch ?? fetch;
  }

  private split(key: string) {
    return splitKey(key, this.buckets);
  }

  private async api<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    const res = await this.fetchFn(`${this.cfg.internalUrl.replace(/\/$/, '')}/storage/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.cfg.serviceRoleKey}`,
        apikey: this.cfg.serviceRoleKey,
        'content-type': 'application/json',
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`storage ${method} ${path} failed (${res.status}): ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  private external(relative: string): string {
    return `${this.cfg.publicUrl.replace(/\/$/, '')}/storage/v1${relative.startsWith('/') ? '' : '/'}${relative}`;
  }

  async createSignedUpload(key: string, contentType: 'image/webp', contentLength: number): Promise<SignedUpload> {
    assertSafeKey(key);
    const { bucket, path } = this.split(key);
    // x-upsert lets a retake overwrite the same slot within the URL budget.
    const res = await this.api<{ url: string }>('POST', `/object/upload/sign/${bucket}/${encodePath(path)}`, {}, {
      'x-upsert': 'true',
    });
    return {
      url: this.external(res.url),
      method: 'PUT',
      headers: { 'content-type': contentType, 'content-length': String(contentLength) },
      expiresInSeconds: UPLOAD_URL_TTL_S,
    };
  }

  async getObject(key: string): Promise<Uint8Array | null> {
    assertSafeKey(key);
    const { bucket, path } = this.split(key);
    const res = await this.fetchFn(`${this.cfg.internalUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${encodePath(path)}`, {
      headers: { authorization: `Bearer ${this.cfg.serviceRoleKey}`, apikey: this.cfg.serviceRoleKey },
    });
    if (res.status === 404 || res.status === 400) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw new Error(`storage GET ${key} failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    assertSafeKey(key);
    const { bucket, path } = this.split(key);
    const res = await this.api<{ signedURL: string }>('POST', `/object/sign/${bucket}/${encodePath(path)}`, {
      expiresIn: expiresInSeconds,
    });
    return this.external(res.signedURL);
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    assertSafeKey(fromKey);
    assertSafeKey(toKey);
    const from = this.split(fromKey);
    const to = this.split(toKey);
    const body = { bucketId: from.bucket, sourceKey: from.path, destinationBucket: to.bucket, destinationKey: to.path };
    await this.api('POST', '/object/copy', body, { 'x-upsert': 'true' }); // without it an existing target is a 409
  }

  /** Recursively lists object paths under a folder (Storage lists one level; folders have id null). */
  private async listAll(bucket: string, folder: string): Promise<{ path: string; createdAt: number }[]> {
    const out: { path: string; createdAt: number }[] = [];
    for (let offset = 0; ; offset += 1000) {
      const items = await this.api<ListItem[]>('POST', `/object/list/${bucket}`, {
        prefix: folder,
        limit: 1000,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      for (const it of items) {
        const full = folder ? `${folder}/${it.name}` : it.name;
        if (it.id === null) out.push(...(await this.listAll(bucket, full)));
        else out.push({ path: full, createdAt: it.created_at ? Date.parse(it.created_at) : 0 });
      }
      if (items.length < 1000) return out;
    }
  }

  private async removePaths(bucket: string, paths: string[]): Promise<number> {
    for (let i = 0; i < paths.length; i += 1000) {
      await this.api('DELETE', `/object/${bucket}`, { prefixes: paths.slice(i, i + 1000) });
    }
    return paths.length;
  }

  async deletePrefix(prefix: string): Promise<number> {
    const { bucket, path } = this.split(prefix);
    const objects = await this.listAll(bucket, path.replace(/\/$/, ''));
    return this.removePaths(bucket, objects.map((o) => o.path));
  }

  /** Emulation of the R2 24h lifecycle rule on temp-scans/ (hourly pg_cron → dev-tools / storage-gc). */
  async deleteTempOlderThan(cutoffMs: number): Promise<number> {
    const bucket = this.buckets['temp-scans'];
    const objects = await this.listAll(bucket, '');
    return this.removePaths(bucket, objects.filter((o) => o.createdAt < cutoffMs).map((o) => o.path));
  }

  publicUrl(key: string): string {
    const { bucket, path } = this.split(key);
    return this.external(`/object/public/${bucket}/${encodePath(path)}`);
  }
}
