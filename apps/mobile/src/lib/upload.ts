/**
 * Uploads a local file to a server-issued signed URL with a raw binary PUT. Used by both storage
 * adapters: R2 presigned PUT (beta/prod) and local Supabase Storage signed upload (dev) — the
 * server locks content-type / content-length, so the exact headers it returns must be sent back.
 */
import { File, UploadType } from 'expo-file-system';

import type { SignedUploadTarget } from '@/providers/types';

export class UploadFailedError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`upload failed with HTTP ${status}`);
    this.name = 'UploadFailedError';
  }
}

export async function putFileToSignedUrl(target: SignedUploadTarget, fileUri: string): Promise<void> {
  const result = await new File(fileUri).upload(target.url, {
    httpMethod: target.method,
    uploadType: UploadType.BINARY_CONTENT,
    headers: target.headers,
  });
  if (result.status < 200 || result.status >= 300) throw new UploadFailedError(result.status, result.body.slice(0, 300));
}
