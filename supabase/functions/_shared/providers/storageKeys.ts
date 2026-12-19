/** Storage key layout (spec §6.1) — shared by both StorageAdapters and every function that builds keys. */

export const SCAN_SLOTS = ['front', 'detail', 'label'] as const;
export type ScanSlot = (typeof SCAN_SLOTS)[number];

export const MAX_UPLOAD_BYTES = 614_400; // 600 KB (spec §6.2)
export const MAX_UPLOAD_URLS_PER_SCAN = 3;
export const UPLOAD_URL_TTL_S = 120;
export const UPLOAD_CONTENT_TYPE = 'image/webp' as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export const tempScanKey = (uid: string, scanId: string, slot: ScanSlot) => `temp-scans/${uid}/${scanId}/${slot}.webp`;
export const userScanKey = (uid: string, scanId: string, slot: ScanSlot) => `users/${uid}/scans/${scanId}/${slot}.webp`;
export const publicListingKey = (listingId: string, idx: number) => `public-listings/${listingId}/${idx}.webp`;

/** Rejects path tricks before a key ever reaches a signer ('..', '//', absolute, odd characters). */
export function assertSafeKey(key: string): void {
  if (!/^(temp-scans|users|public-listings)\/[A-Za-z0-9._\-/]+$/.test(key) || key.includes('..') || key.includes('//')) {
    throw new Error(`unsafe storage key: ${key}`);
  }
}
