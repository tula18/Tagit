/**
 * LocalStorageAdapter (APP_ENV=dev, spec §6): the StorageAdapter contract on LOCAL Supabase Storage
 * (buckets dev-temp-scans, dev-users, dev-public-listings). Never leaves the machine.
 */
import { DEV_BUCKETS, type StorageApiConfig, SupabaseStorageApiAdapter } from '../supabaseStorageApi.ts';

export { splitKey } from '../supabaseStorageApi.ts';
export type LocalStorageConfig = StorageApiConfig;

export class LocalStorageAdapter extends SupabaseStorageApiAdapter {
  readonly name = 'LocalStorageAdapter';
  readonly isMock = true;
  constructor(cfg: LocalStorageConfig) {
    super(cfg, DEV_BUCKETS);
  }
}
