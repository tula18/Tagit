/**
 * Persistence boundary of the scan flow. Handlers depend on `ScanStore` only, so the e2e tests run
 * the real handlers against an in-memory store; `SupabaseScanStore` is the service-role
 * implementation over the Phase 3 RPCs (all quota/charging logic lives in Postgres, atomically).
 */
import type { ProDevice } from '@tagit/shared/billing/index.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StageA } from '@tagit/shared/schemas/stageA.ts';
import type { AiQuestion } from '@tagit/shared/templates/aiQuestions.ts';
import type { QuestionSet } from '@tagit/shared/templates/questions.ts';

import type { Comp } from '../providers/types.ts';
import type { CacheRow, CompsStore } from './comps.ts';

export type ScanStatus = 'identifying' | 'awaiting_answers' | 'valuating' | 'complete' | 'failed' | 'rejected';
export type QuotaPick = { source: string; tier: 'full' | 'lite' };

/** What identify remembers for valuate (stored in scans.provenance_json). */
export interface ScanContext {
  provenance: {
    source: 'camera' | 'gallery';
    capture_token: string | null;
    seconds_since_capture: number | null;
  } | null;
  ocr_text: string | null;
  barcode_gtin: string | null;
  locale: 'he' | 'en';
  slots: string[];
  /** sha256 per uploaded photo, to notice a new detail or label photo. Missing on scans made before 2026-12-22. */
  photo_hashes?: Record<string, string>;
  /** How often new photos re-identified this scan. */
  relooks?: number;
}

export interface StoredComps {
  key: string;
  tier: 'full' | 'lite';
  cache: string;
  comps: Comp[];
  lensTitles: string[];
  /** Diagnostics: whether visual search (Lens) was requested. */
  visual?: boolean;
  /** Per-vendor outcome of this fetch (ok / count / ms); empty on a cache hit. For debugging only. */
  sources?: { name: string; ok: boolean; count: number; ms: number; error?: string }[];
}

/** The questions a scan showed and the identity they were written for (scans.questions_json). */
export interface StoredQuestions {
  key: string;
  set: QuestionSet;
}

export interface ScanRow {
  id: string;
  user_id: string;
  device_key: string | null;
  status: ScanStatus;
  scan_tier: 'full' | 'lite';
  photo_paths: string[];
  context: ScanContext | null;
  stage_a: StageA | null;
  /** Null on scans made before 2026-12-22. */
  questions: StoredQuestions | null;
  comps: StoredComps | null;
  valuation: Record<string, unknown> | null;
  counted: boolean;
  quota_source: string | null;
  region: 'IL' | 'US';
  currency: 'ILS' | 'USD';
  in_vault: boolean;
}

export interface FinalizeInput {
  scanId: string;
  userId: string;
  deviceKey: string | null;
  allowUntrusted: boolean;
  /** Staging tester pass: recorded as source 'tester', full tier, no quota consumed. */
  tester?: boolean;
  answers: unknown;
  comps: unknown;
  valuation: unknown;
  listingCopy: unknown;
  confidence: number;
}

export class QuotaExhaustedError extends Error {
  constructor() {
    super('quota_exhausted');
    this.name = 'QuotaExhaustedError';
  }
}

export interface ScanStore extends CompsStore {
  /** Device trust ladder → only attested/unverified devices are returned as usable for free quota. */
  quotaPick(userId: string, deviceKey: string | null, consume: boolean, allowUntrusted: boolean): Promise<QuotaPick | null>;
  marketRegion(userId: string): Promise<'IL' | 'US'>;
  /** 2-device Pro cap (§8.2): registers/refreshes the device; 'limit' lists the two active ones. */
  proDeviceTouch(userId: string, deviceKey: string): Promise<{ status: 'ok' | 'limit'; devices: ProDevice[] | null }>;
  /** REST v2 fallback result: upgrade a missing/expired Pro row to active. */
  applyRestFallback(userId: string, expiresAt: string | null): Promise<void>;
  findRepeat(userId: string, dhashSigned: string): Promise<string | null>;
  insertScan(row: {
    id: string;
    userId: string;
    deviceKey: string | null;
    tier: 'full' | 'lite';
    photoPaths: string[];
    context: ScanContext;
    dhashSigned: string;
    region: 'IL' | 'US';
    currency: 'ILS' | 'USD';
  }): Promise<boolean>;
  updateScan(
    id: string,
    patch: Partial<{
      status: ScanStatus;
      stage_a: StageA;
      questions: StoredQuestions;
      /** Null while comps for a new identity are being fetched. */
      comps: StoredComps | null;
      context: ScanContext;
      model_versions: unknown;
      unsafe_delete_at: string;
      photo_paths: string[];
      in_vault: boolean;
    }>,
  ): Promise<void>;
  getScan(id: string, userId: string): Promise<ScanRow | null>;
  /** AI questions saved for this model, or null. */
  modelQuestions(key: string, version: string): Promise<AiQuestion[] | null>;
  /** Saves the first set for a model; returns the one that is stored (an earlier scan may have won). */
  saveModelQuestions(key: string, version: string, questions: AiQuestion[]): Promise<AiQuestion[]>;
  uploadHashes(userId: string, scanId: string): Promise<Record<string, string | null>>;
  consumeCaptureToken(token: string, userId: string): Promise<boolean>;
  fxIlsPerUsd(): Promise<number>;
  finalize(input: FinalizeInput): Promise<{ source: string; tier: 'full' | 'lite'; charged: boolean }>;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

function rowFrom(r: Record<string, unknown>): ScanRow {
  return {
    id: r.id as string,
    user_id: r.user_id as string,
    device_key: (r.device_key as string | null) ?? null,
    status: r.status as ScanStatus,
    scan_tier: r.scan_tier as 'full' | 'lite',
    photo_paths: (r.photo_paths as string[]) ?? [],
    context: (r.provenance_json as ScanContext | null) ?? null,
    stage_a: (r.stage_a_json as StageA | null) ?? null,
    questions: (r.questions_json as StoredQuestions | null) ?? null,
    comps: (r.comps_json as StoredComps | null) ?? null,
    valuation: (r.valuation_json as Record<string, unknown> | null) ?? null,
    counted: r.counted === true,
    quota_source: (r.quota_source as string | null) ?? null,
    region: r.region as 'IL' | 'US',
    currency: r.currency as 'ILS' | 'USD',
    in_vault: r.in_vault === true,
  };
}

export class SupabaseScanStore implements ScanStore {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  }

  async quotaPick(userId: string, deviceKey: string | null, consume: boolean, allowUntrusted: boolean): Promise<QuotaPick | null> {
    const rows = await this.rpc<QuotaPick[]>('scan_quota_pick', {
      p_user: userId,
      p_device_key: deviceKey,
      p_consume: consume,
      p_allow_untrusted: allowUntrusted,
    });
    return rows?.[0] ?? null;
  }

  async proDeviceTouch(userId: string, deviceKey: string): Promise<{ status: 'ok' | 'limit'; devices: ProDevice[] | null }> {
    const rows = await this.rpc<{ status: 'ok' | 'limit'; devices: ProDevice[] | null }[]>('pro_device_touch', { p_user: userId, p_device_key: deviceKey });
    return rows?.[0] ?? { status: 'ok', devices: null };
  }

  async applyRestFallback(userId: string, expiresAt: string | null): Promise<void> {
    await this.rpc('rc_apply_rest_fallback', { p_user: userId, p_expires_at: expiresAt });
  }

  async marketRegion(userId: string): Promise<'IL' | 'US'> {
    const { data } = await this.db.from('scan_quotas').select('market_region').eq('user_id', userId).maybeSingle();
    return data?.market_region === 'US' ? 'US' : 'IL';
  }

  findRepeat(userId: string, dhashSigned: string): Promise<string | null> {
    return this.rpc<string | null>('find_repeat_scan', { p_user: userId, p_dhash: dhashSigned, p_max: 4 });
  }

  async insertScan(row: Parameters<ScanStore['insertScan']>[0]): Promise<boolean> {
    const { error } = await this.db.from('scans').insert({
      id: row.id,
      user_id: row.userId,
      device_key: row.deviceKey,
      status: 'identifying',
      scan_tier: row.tier,
      photo_paths: row.photoPaths,
      provenance_json: row.context,
      front_dhash: row.dhashSigned,
      region: row.region,
      currency: row.currency,
    });
    if (error?.code === '23505') return false; // scan_id already used
    if (error) throw new Error(`insert scan: ${error.message}`);
    return true;
  }

  async updateScan(id: string, patch: Parameters<ScanStore['updateScan']>[1]): Promise<void> {
    const cols: Record<string, unknown> = {};
    if (patch.status) cols.status = patch.status;
    if (patch.stage_a) cols.stage_a_json = patch.stage_a;
    if (patch.questions) cols.questions_json = patch.questions;
    if (patch.comps !== undefined) cols.comps_json = patch.comps;
    if (patch.context) cols.provenance_json = patch.context;
    if (patch.model_versions) cols.model_versions = patch.model_versions;
    if (patch.unsafe_delete_at) cols.unsafe_delete_at = patch.unsafe_delete_at;
    if (patch.photo_paths) cols.photo_paths = patch.photo_paths;
    if (patch.in_vault !== undefined) cols.in_vault = patch.in_vault;
    const { error } = await this.db.from('scans').update(cols).eq('id', id);
    if (error) throw new Error(`update scan: ${error.message}`);
  }

  async getScan(id: string, userId: string): Promise<ScanRow | null> {
    const { data, error } = await this.db.from('scans').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) throw new Error(`get scan: ${error.message}`);
    return data ? rowFrom(data) : null;
  }

  async modelQuestions(key: string, version: string): Promise<AiQuestion[] | null> {
    const { data, error } = await this.db.from('item_questions').select('questions_json').eq('normalized_key', key).eq('version', version).maybeSingle();
    if (error) throw new Error(`model questions: ${error.message}`);
    return (data?.questions_json as AiQuestion[] | undefined) ?? null;
  }

  async saveModelQuestions(key: string, version: string, questions: AiQuestion[]): Promise<AiQuestion[]> {
    const { error } = await this.db.from('item_questions').insert({ normalized_key: key, version, questions_json: questions });
    if (!error) return questions;
    if (error.code !== '23505') throw new Error(`save model questions: ${error.message}`);
    return (await this.modelQuestions(key, version)) ?? questions;
  }

  async uploadHashes(userId: string, scanId: string): Promise<Record<string, string | null>> {
    const rows = await this.rpc<{ slot: string; sha256_hex: string | null }[]>('upload_grant_hashes', { p_user_id: userId, p_scan_id: scanId });
    return Object.fromEntries((rows ?? []).map((r) => [r.slot, r.sha256_hex]));
  }

  async consumeCaptureToken(token: string, userId: string): Promise<boolean> {
    return (await this.rpc<boolean | null>('consume_nonce_for', { p_nonce: token, p_purpose: 'capture', p_user_id: userId })) === true;
  }

  async fxIlsPerUsd(): Promise<number> {
    return Number(await this.rpc<number>('fx_ils_per_usd', {})) || 3.39;
  }

  async finalize(i: FinalizeInput) {
    const { data, error } = await this.db.rpc('finalize_scan_valuation', {
      p_scan: i.scanId,
      p_user: i.userId,
      p_device_key: i.deviceKey,
      p_allow_untrusted: i.allowUntrusted,
      p_answers: i.answers,
      p_comps: i.comps,
      p_valuation: i.valuation,
      p_listing_copy: i.listingCopy,
      p_confidence: Math.round(i.confidence),
      ...(i.tester ? { p_tester: true } : {}),
    });
    if (error?.message.includes('quota_exhausted')) throw new QuotaExhaustedError();
    if (error) throw new Error(`finalize: ${error.message}`);
    const row = (data as { source: string; tier: 'full' | 'lite'; charged: boolean }[])[0]!;
    return row;
  }

  // --- CompsStore ---------------------------------------------------------------------------
  async lookup(q: { key: string; gtin: string | null; region: 'IL' | 'US' }): Promise<CacheRow | null> {
    const rows = await this.rpc<{ normalized_key: string; comps_json: Comp[]; expires_at: string; created_at: string; match: CacheRow['match'] }[]>(
      'item_cache_lookup',
      { p_key: q.key, p_gtin: q.gtin, p_region: q.region },
    );
    const r = rows?.[0];
    return r ? { normalizedKey: r.normalized_key, compsJson: r.comps_json, expiresAt: r.expires_at, createdAt: r.created_at, match: r.match } : null;
  }

  async upsert(row: Parameters<CompsStore['upsert']>[0]): Promise<void> {
    const currency = row.region === 'IL' ? 'ILS' : 'USD';
    await this.rpc('item_cache_upsert', {
      p_key: row.key,
      p_gtin: row.gtin,
      p_category: row.category,
      p_region: row.region,
      p_comps: row.comps,
      p_currency: currency,
      p_median: median(row.comps.filter((c) => c.kind !== 'new_retail' && c.currency === currency).map((c) => c.price)),
      p_ttl_days: row.ttlDays,
      p_title: row.title ?? null,
    });
  }

  async tagitSold(q: { key: string; currency: 'ILS' | 'USD' }): Promise<Comp[]> {
    return (await this.rpc<Comp[]>('tagit_sold_comps', { p_key: q.key, p_currency: q.currency })) ?? [];
  }
}
