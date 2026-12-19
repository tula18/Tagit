/**
 * SupabaseStorageAdapter — APP_ENV=staging ONLY (zero-card cloud staging). The StorageAdapter contract on
 * Supabase CLOUD Storage (buckets stg-temp-scans, stg-users, stg-public-listings, created by
 * `pnpm staging:setup`). The R2 24h temp-scans/ lifecycle rule is emulated by an hourly pg_cron job
 * calling the staging-only storage-gc function. A real service (not a mock), but createServerProviders()
 * refuses it in beta/prod, where Cloudflare R2 stays mandatory.
 */
import { STAGING_BUCKETS, type StorageApiConfig, SupabaseStorageApiAdapter } from '../supabaseStorageApi.ts';

export class SupabaseStorageAdapter extends SupabaseStorageApiAdapter {
  readonly name = 'SupabaseStorageAdapter';
  readonly isMock = false;
  constructor(cfg: StorageApiConfig) {
    super(cfg, STAGING_BUCKETS);
  }
}
