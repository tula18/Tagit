/**
 * Scan flow handlers (spec §7.1, §8.1, §9.2):
 *   POST /scan-identify  repeat gate → quota peek (402 early, nothing deducted) → rate limit → upload
 *                        sha256 re-check → Stage A (fast → escalate → fallback) → guardrail gate
 *                        ($0 comps on reject) → 3-tap questions; comps prefetched via waitUntil.
 *   POST /scan-valuate   answers → comps (prefetched / polled ≤6s / inline 4s) → Stage B (deterministic)
 *                        → badge + listing copy → atomic finalize (quota consumed exactly once here).
 *   POST /scan-save      temp-scans → users/{uid}/scans/{id}/ + in_vault.
 * A scan whose Stage A failed is marked `failed` and can never reach finalize: automatic refund.
 */
import { badgeEligibility } from '@tagit/shared/pricing/badgeEligible.ts';
import { computeValuation } from '@tagit/shared/pricing/computeValuation.ts';
import { LENS_CORRECTION_MAX_CONF, lensConsensus } from '@tagit/shared/pricing/lensConsensus.ts';
import type { Category } from '@tagit/shared/pricing/types.ts';
import {
  type IdentifiedItem,
  type ScanIdentifyResponse,
  ScanIdentifyRequestSchema,
  ScanSaveRequestSchema,
  type ScanValuateResponse,
  ScanValuateRequestSchema,
} from '@tagit/shared/schemas/scanApi.ts';
import { AI_QUESTIONS_VERSION, buildCanonicalKey, type StageA, stageASpec } from '@tagit/shared/schemas/stageA.ts';
import { aiQuestionsIssue, buildAiQuestions, sameIdentity, withoutVersionEffect } from '@tagit/shared/templates/aiQuestions.ts';
import { generateListingCopy, itemName } from '@tagit/shared/templates/listingCopy.ts';
import { buildQuestions, IncompleteAnswersError, type QuestionSet, resolveAnswers } from '@tagit/shared/templates/questions.ts';

import { base64Encode, deviceKey as computeDeviceKey, sha256Hex } from '../crypto.ts';
import { type AttestKeyStore, checkDeviceAssertion, DEVICE_HEADERS } from '../deviceAssertion.ts';
import { newPriceOn, type ServerEnv } from '../env.ts';
import { type AuthLookup, type AuthUser, postHandler } from '../fn.ts';
import { isStagingTester } from '../stagingTester.ts';
import { errorBody } from '../http.ts';
import { type ScanSlot, tempScanKey, userScanKey } from '../providers/storageKeys.ts';
import type { ServerProviders, VisionProviderAdapter } from '../providers/types.ts';
import { orchestrateComps } from './comps.ts';
import { QuotaExhaustedError, type QuotaPick, type ScanContext, type ScanRow, type ScanStore, type StoredComps } from './store.ts';
import { ESCALATION_THRESHOLD, runRelook, runStageA, StageAFailedError } from './visionPipeline.ts';

export const DEV_SCENARIO_HEADER = 'x-tagit-dev-scenario';
export const COMPS_POLL_MS = 10_000; // vendors, a second search and the listing check
export const COMPS_TIMEOUT_MS = 4000;

export interface ScanDeps {
  resolve: () => { env: ServerEnv; providers: ServerProviders };
  auth: AuthLookup;
  store: ScanStore;
  rateLimit: (key: string, windowS: number, max: number) => Promise<boolean>;
  attestKeys: AttestKeyStore;
  /** AI_VISION_FALLBACK_PROVIDER adapter (null when none). */
  fallbackVision: (env: ServerEnv) => VisionProviderAdapter | null;
  /** EdgeRuntime.waitUntil in production; tests await the promise. */
  background: (p: Promise<unknown>) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** APP_ENV=dev only: Dev Menu settings (dev_settings seed table); null when unavailable. */
  devSettings?: () => Promise<{ scenario: string; ai_hard_failure: boolean; market_region: 'IL' | 'US' } | null>;
}

const CATEGORY_NAME: Record<Category, { en: string; he: string }> = {
  phones: { en: 'Phone', he: 'טלפון' },
  computers: { en: 'Computer', he: 'מחשב' },
  audio: { en: 'Audio device', he: 'מוצר שמע' },
  gaming: { en: 'Gaming console', he: 'קונסולת משחק' },
  appliances: { en: 'Home appliance', he: 'מוצר חשמל' },
  sneakers_fashion: { en: 'Fashion item', he: 'פריט אופנה' },
  bikes_sports: { en: 'Sports gear', he: 'ציוד ספורט' },
  furniture: { en: 'Furniture', he: 'רהיט' },
  general: { en: 'Item', he: 'פריט' },
};

/** Unsigned 16-hex dHash → signed bigint text (Postgres bigint). */
export const dhashToSigned = (hex: string) => BigInt.asIntN(64, BigInt(`0x${hex}`)).toString();

const fallbackName = (a: StageA) => {
  const alt = a.top_3_alternates[0]?.label;
  return alt && !a.brand ? { en: alt, he: alt } : CATEGORY_NAME[a.category];
};

export function identifiedItem(a: StageA): IdentifiedItem {
  const input = { brand: a.brand, model: a.model, variant: a.variant, fallbackName: fallbackName(a) };
  const [x, y] = a.top_3_alternates;
  return {
    brand: a.brand,
    model: a.model,
    variant: a.variant,
    title: { en: itemName(input, 'en'), he: itemName(input, 'he') },
    category: a.category,
    idConfidence: a.id_confidence,
    alternates: a.top_3_alternates,
    needsLabelPhoto: a.needs_label_photo,
    needsModelConfirmation: a.id_confidence < ESCALATION_THRESHOLD || (!!x && !!y && x.confidence - y.confidence < 0.2),
  };
}

/** Label text used for "● FROM LABEL" — ignored when the label (or extra photos) don't match Photo 1. */
function labelText(a: StageA, ctx: ScanContext | null): string | null {
  if (!ctx || a.label_matches_visual_model === 'no' || !a.photos_match_same_item) return null;
  const t = [ctx.ocr_text, ctx.barcode_gtin].filter(Boolean).join('\n');
  return t || null;
}

export const questionsFor = (a: StageA, ctx: ScanContext | null): QuestionSet => buildQuestions(a.category, a.missing_price_driver, labelText(a, ctx), a.canonical_key);

/** AI_QUESTIONS=on: the AI writes the 3 questions (docs/AI_QUESTIONS.md). Anything else = template questions. */
export const aiQuestionsOn = (env: ServerEnv): boolean => (env.get('AI_QUESTIONS') ?? '').trim().toLowerCase() === 'on';

/**
 * The questions a new scan shows: the set saved for this model → the set the AI wrote for this photo → templates.
 * A saved set is shown to every user who scans the model, so it is only taken from a confident, clean identification.
 */
async function chooseQuestions(deps: ScanDeps, env: ServerEnv, providers: ServerProviders, a: StageA, ctx: ScanContext): Promise<QuestionSet> {
  if (!aiQuestionsOn(env)) return questionsFor(a, ctx);
  const label = labelText(a, ctx);
  const named = !!a.brand && !!a.model;
  const issue = aiQuestionsIssue(a.questions, a.category);
  let source = issue ? 'template' : 'scan';
  let raw = issue ? null : a.questions;
  try {
    const saved = named ? await deps.store.modelQuestions(a.canonical_key, AI_QUESTIONS_VERSION) : null;
    if (saved && !aiQuestionsIssue(saved, a.category)) {
      raw = saved;
      source = 'model';
    } else if (raw && !saved && named && a.id_confidence >= ESCALATION_THRESHOLD && !a.prompt_injection_detected && a.photos_match_same_item && a.label_matches_visual_model !== 'no') {
      raw = await deps.store.saveModelQuestions(a.canonical_key, AI_QUESTIONS_VERSION, raw);
    }
  } catch (e) {
    providers.telemetry.error(e, { fn: 'chooseQuestions' }); // the scan still has its own set or the templates
  }
  providers.telemetry.event('ai_questions', { source, issue: issue ?? 'none' });
  return buildAiQuestions(raw, a.category, label) ?? questionsFor(a, ctx);
}

type Gate = { reason: 'not_sellable' | 'unsafe' | 'junk' } | null;
export function guardrailGate(a: StageA): Gate {
  if (!a.safety_ok) return { reason: 'unsafe' };
  if (!a.is_sellable_item) return { reason: 'not_sellable' };
  if (a.junk_reason !== 'none') return { reason: 'junk' };
  return null;
}

function flags(a: StageA) {
  return { stockPhoto: a.is_screen_or_stock_photo, photosMismatch: !a.photos_match_same_item, labelMismatch: a.label_matches_visual_model === 'no' };
}

export interface Caller {
  user: AuthUser;
  deviceKey: string | null;
  allowUntrusted: boolean;
  devScenario: string | undefined;
  devRegion: 'IL' | 'US' | undefined;
  /** Staging tester pass: unlimited scans / Price Checks, no hourly scan limit (staging only). */
  tester: boolean;
}

/** Auth + device identity. A failed assertion drops the device (→ no free/guest quota, paid still works). */
export async function caller(deps: ScanDeps, ctx: { req: Request; env: ServerEnv; providers: ServerProviders; raw: string }): Promise<Caller | null> {
  const user = await deps.auth(ctx.req);
  if (!user) return null;
  const allow = (ctx.env.get('APP_REVIEW_ALLOWLIST_EMAILS') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const allowUntrusted = !!user.email && allow.includes(user.email.toLowerCase());

  const device = await checkDeviceAssertion(ctx.req, ctx.raw, ctx.providers.attestation, deps.attestKeys);
  const platform = ctx.req.headers.get(DEVICE_HEADERS.platform);
  const stable = ctx.req.headers.get(DEVICE_HEADERS.stableId);
  const pepper = ctx.env.get('DEVICE_KEY_PEPPER');
  let deviceKey: string | null = null;
  if (pepper && stable && /^[A-Za-z0-9._-]{8,128}$/.test(stable) && (platform === 'ios' || platform === 'android') && device.trust !== 'failed') {
    deviceKey = await computeDeviceKey(pepper, platform, stable);
  }
  if (device.trust !== 'attested') ctx.providers.telemetry.event('scan_assertion_degraded', { trust: device.trust, reason: device.reason ?? null });
  let devScenario: string | undefined;
  let devRegion: 'IL' | 'US' | undefined;
  if (ctx.env.appEnv === 'dev') {
    const s = deps.devSettings ? await deps.devSettings().catch(() => null) : null;
    devScenario = ctx.req.headers.get(DEV_SCENARIO_HEADER) ?? (s?.ai_hard_failure ? 'stage_a_failure' : s?.scenario);
    devRegion = s?.market_region;
  }
  const tester = isStagingTester(ctx.env.appEnv, (k) => ctx.env.get(k), user);
  return { user, deviceKey, allowUntrusted, devScenario, devRegion, tester };
}

async function prefetchComps(
  deps: ScanDeps,
  providers: ServerProviders,
  scan: { id: string; region: 'IL' | 'US'; tier: 'full' | 'lite'; frontKey: string },
  a: StageA,
  gtin: string | null,
  devScenario: string | undefined,
): Promise<StoredComps> {
  const needsVisual = a.id_confidence < ESCALATION_THRESHOLD && !gtin;
  const run = async (id: StageA, visual: boolean) => await orchestrateComps({
    adapter: providers.comps,
    store: deps.store,
    category: a.category,
    title: id.brand || id.model ? identifiedItem(id).title.en : null,
    nowMs: (deps.now ?? Date.now)(),
    query: {
      canonicalKey: id.canonical_key,
      searchQueries: id.search_queries,
      gtin,
      region: scan.region,
      tier: scan.tier,
      needsVisualSearch: visual,
      imageUrl: visual ? await providers.storage.signedGetUrl(scan.frontKey, 300) : null,
      timeoutMs: COMPS_TIMEOUT_MS,
      devScenario,
    },
  });
  let r = await run(a, needsVisual);
  if (r.revalidate) deps.background(r.revalidate);
  let final = a;
  const fix = needsVisual && a.id_confidence < LENS_CORRECTION_MAX_CONF ? lensConsensus(r.lensTitles, a.brand) : null;
  if (fix) {
    const corrected: StageA = {
      ...a,
      brand: fix.brand,
      model: fix.model,
      variant: null,
      canonical_key: buildCanonicalKey(a.category, fix.brand, fix.model, null),
      search_queries: { en: [fix.query], he: [fix.query] },
      top_3_alternates: [], // they were guesses around the misread name
    };
    // The answers stay valid: /scan-valuate prices the saved question set and drops its version answer.
    const r2 = await run(corrected, false);
    if (r2.comps.some((c) => c.kind === 'active_used' || c.kind === 'sold')) {
      if (r2.revalidate) deps.background(r2.revalidate);
      final = corrected;
      r = { ...r2, lensTitles: r.lensTitles, sources: [...r.sources, ...r2.sources] };
      await deps.store.updateScan(scan.id, { stage_a: corrected });
      providers.telemetry.event('lens_identity_fix', {});
    }
  }
  const stored: StoredComps = { key: final.canonical_key, tier: scan.tier, cache: r.cache, comps: r.comps, lensTitles: r.lensTitles, sources: r.sources, visual: needsVisual };
  await deps.store.updateScan(scan.id, { comps: stored });
  providers.telemetry.event('comps_ready', { cache: r.cache, n: r.comps.length, sources: r.sources.map((s) => `${s.name}:${s.ok ? s.count : 'x'}`).join(',') });
  return stored;
}

// --- /scan-identify ------------------------------------------------------------------------------
type ScanImage = { slot: ScanSlot; mimeType: 'image/webp'; base64: string };

/** Reads the uploaded photos. Presigned URLs are not single-use: the bytes must hash to the latest declared sha256. */
async function loadPhotos(
  providers: ServerProviders,
  uid: string,
  scanId: string,
  slots: ScanSlot[],
  declared: Record<string, string | null>,
): Promise<{ images: ScanImage[] } | { missing: ScanSlot }> {
  const images: ScanImage[] = [];
  for (const slot of slots) {
    const bytes = await providers.storage.getObject(tempScanKey(uid, scanId, slot));
    const want = declared[slot];
    if (!bytes || !want || (await sha256Hex(bytes)) !== want) return { missing: slot };
    // Inline bytes (already read for the hash check): saves the vision API a ~0.6 s fetch from Storage.
    images.push({ slot, mimeType: 'image/webp', base64: base64Encode(bytes) });
  }
  return { images };
}

const hashesOf = (slots: string[], declared: Record<string, string | null>) =>
  Object.fromEntries(slots.flatMap((s) => (declared[s] ? [[s, declared[s]]] : []))) as Record<string, string>;

/** Free re-identifications per scan, so one front photo cannot be used to identify many items. */
const MAX_RELOOKS = 3;

/** True when a detail or label photo is new compared with the ones the earlier scan was identified from. */
function hasNewPhoto(slots: string[], hashes: Record<string, string>, earlier: ScanRow, earlierHashes: Record<string, string | null>): boolean {
  return slots.some((s) => {
    if (s === 'front') return false;
    if (!earlier.context?.slots.includes(s)) return true;
    return !!earlierHashes[s] && !!hashes[s] && earlierHashes[s] !== hashes[s]; // unknown = treated as the same photo
  });
}

export function createScanIdentifyHandler(deps: ScanDeps) {
  /**
   * Same front photo as an earlier scan, but with a new detail or label photo: identify again from all photos and update
   * that scan. It stays the same scan, so no quota is used and an already counted one is not counted twice (§7.2 Gate 1).
   */
  async function relook(
    earlier: ScanRow,
    input: { scan_id: string; slots: ScanSlot[]; provenance: ScanContext['provenance']; ocr_text: string | null; barcode_gtin: string | null; locale: 'he' | 'en'; dhash: string },
    { env, providers, who }: { env: ServerEnv; providers: ServerProviders; who: NonNullable<Awaited<ReturnType<typeof caller>>> },
  ): Promise<ScanIdentifyResponse | null> {
    const uid = who.user.id;
    const relooks = earlier.context?.relooks ?? 0;
    if (!earlier.stage_a || relooks >= MAX_RELOOKS) return null;
    const declared = await deps.store.uploadHashes(uid, input.scan_id);
    const hashes = hashesOf(input.slots, declared);
    const before = earlier.context?.photo_hashes ?? (await deps.store.uploadHashes(uid, earlier.id));
    if (!hasNewPhoto(input.slots, hashes, earlier, before)) return null;
    if (!who.tester && !(await deps.rateLimit(`scan:relook:${uid}`, 3600, 6))) return null;

    const loaded = await loadPhotos(providers, uid, input.scan_id, input.slots, declared);
    if ('missing' in loaded) return null;
    const run = await runRelook(
      { primary: providers.vision, fallback: null },
      {
        images: loaded.images,
        ocrText: input.ocr_text ?? undefined,
        barcodeGtin: input.barcode_gtin ?? undefined,
        locale: input.locale,
        questionMode: aiQuestionsOn(env) ? 'ai' : 'driver',
        dhash: input.dhash,
        devScenario: who.devScenario,
      },
      earlier.stage_a,
    );
    if (!run) {
      providers.telemetry.event('scan_relook_kept', {});
      return null;
    }
    const a = run.result.stageA;
    const quota = { source: 'cached' as const, tier: earlier.scan_tier };
    const gate = guardrailGate(a);
    if (gate && gate.reason !== 'unsafe') return null; // e.g. the new photo is a blur: keep the earlier answer
    if (gate) {
      await deps.store.updateScan(earlier.id, { status: 'rejected', stage_a: a, unsafe_delete_at: new Date((deps.now ?? Date.now)() + 86_400_000).toISOString() });
      deps.background(providers.storage.deletePrefix(`temp-scans/${uid}/${input.scan_id}/`));
      return { scanId: earlier.id, status: 'rejected', cached: false, item: identifiedItem(a), questions: questionsFor(a, earlier.context), rejectReason: gate.reason, flags: flags(a), quota };
    }

    // A saved scan keeps its own photos (My Stuff and listings show them); otherwise the new photos replace the old ones.
    const keepPhotos = earlier.in_vault || !!earlier.photo_paths[0]?.startsWith('users/');
    if (!keepPhotos) {
      await Promise.all(input.slots.map((s) => providers.storage.copy(tempScanKey(uid, input.scan_id, s), tempScanKey(uid, earlier.id, s))));
    }
    const p = input.provenance;
    const context: ScanContext = {
      provenance: keepPhotos ? earlier.context?.provenance ?? null : p && { source: p.source, capture_token: p.capture_token, seconds_since_capture: p.seconds_since_capture },
      ocr_text: input.ocr_text,
      barcode_gtin: input.barcode_gtin,
      locale: input.locale,
      slots: input.slots,
      photo_hashes: hashes,
      relooks: relooks + 1,
    };
    const photoPaths = keepPhotos ? earlier.photo_paths : input.slots.map((s) => tempScanKey(uid, earlier.id, s));
    const questions = await chooseQuestions(deps, env, providers, a, context);
    const sameItem = a.canonical_key === earlier.stage_a.canonical_key;
    await deps.store.updateScan(earlier.id, {
      stage_a: a,
      questions: { key: a.canonical_key, set: questions },
      context,
      photo_paths: photoPaths,
      ...(sameItem ? {} : { comps: null }),
      model_versions: {
        provider: run.result.provider,
        model: run.result.model,
        escalated: true,
        relook: relooks + 1,
        prompt: stageASpec(aiQuestionsOn(env) ? 'none' : 'driver').version,
        attempts: run.attempts.map((t) => `${t.provider}:${t.model}:${t.ok ? 'ok' : 'err'}`),
      },
    });
    if (!sameItem) {
      deps.background(
        prefetchComps(deps, providers, { id: earlier.id, region: earlier.region, tier: earlier.scan_tier, frontKey: photoPaths[0]! }, a, input.barcode_gtin, who.devScenario).catch((e) =>
          providers.telemetry.error(e, { fn: 'prefetchComps' })
        ),
      );
    }
    providers.telemetry.event('scan_relook', { changed: !sameItem, n: relooks + 1 });
    return { scanId: earlier.id, status: 'awaiting_answers', cached: false, item: identifiedItem(a), questions, rejectReason: null, flags: flags(a), quota };
  }

  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const who = await caller(deps, { req, env, providers, raw });
    if (!who) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = ScanIdentifyRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const input = parsed.data;
    const uid = who.user.id;
    const signed = dhashToSigned(input.dhash);

    // Gate 1: 30-day repeat of the same photo → reuse Stage A, no new quota, $0.
    const repeatId = await deps.store.findRepeat(uid, signed);
    const repeat = repeatId ? await deps.store.getScan(repeatId, uid) : null;
    if (repeat?.stage_a) {
      providers.telemetry.event('scan_repeat_hit', {});
      const updated = await relook(repeat, { ...input, slots: input.slots as ScanSlot[] }, { env, providers, who }).catch((e) => {
        providers.telemetry.error(e, { fn: 'relook' });
        return null; // the earlier answer still stands
      });
      if (updated) return reply(updated);
      const res: ScanIdentifyResponse = {
        scanId: repeat.id,
        status: 'awaiting_answers',
        cached: true,
        item: identifiedItem(repeat.stage_a),
        questions: repeat.questions?.set ?? questionsFor(repeat.stage_a, repeat.context),
        rejectReason: null,
        flags: flags(repeat.stage_a),
        quota: { source: 'cached', tier: repeat.scan_tier },
      };
      return reply(res);
    }

    // Quota peek: refuse before spending anything (nothing is deducted until /scan-valuate).
    let pick: QuotaPick | null = who.tester ? { source: 'tester', tier: 'full' } : await deps.store.quotaPick(uid, who.deviceKey, false, who.allowUntrusted);
    // Webhook lag (§8.2): the store SDK says Pro but no Pro row yet → one RevenueCat REST v2 lookup.
    if (!who.tester && input.client_pro && pick?.source !== 'pro' && pick?.source !== 'trial') {
      try {
        const ent = await providers.billing.fetchActiveEntitlement(uid);
        if (ent.active) {
          await deps.store.applyRestFallback(uid, ent.expiresAt);
          pick = await deps.store.quotaPick(uid, who.deviceKey, false, who.allowUntrusted);
        }
      } catch (e) {
        providers.telemetry.error(e, { fn: 'rc_rest_fallback' });
      }
    }
    if (!pick) return fail(402, 'QUOTA_EXHAUSTED', 'no scans left');
    const pro = pick.source === 'pro' || pick.source === 'trial';
    // 2-device Pro cap (§8.2): a 3rd device gets the two active ones back for "Replace device X?".
    if (pro && who.deviceKey) {
      const t = await deps.store.proDeviceTouch(uid, who.deviceKey);
      if (t.status === 'limit') return reply({ ...errorBody('PRO_DEVICE_LIMIT', 'Pro is active on 2 devices'), devices: t.devices ?? [] }, 409);
    }
    const limited = who.tester
      ? false
      : pro
      ? !(await deps.rateLimit(`scan:u:${uid}`, 3600, 15)) || !(await deps.rateLimit(`scan:u:${uid}:d`, 86400, 30))
      : !(await deps.rateLimit(`scan:d:${who.deviceKey ?? uid}`, 3600, 6));
    if (limited) return fail(429, 'RATE_LIMITED', 'too many scans, try again later');

    const region = who.devRegion ?? (await deps.store.marketRegion(uid));
    const declared = await deps.store.uploadHashes(uid, input.scan_id);
    const context: ScanContext = {
      provenance: input.provenance
        ? { source: input.provenance.source, capture_token: input.provenance.capture_token, seconds_since_capture: input.provenance.seconds_since_capture }
        : null,
      ocr_text: input.ocr_text,
      barcode_gtin: input.barcode_gtin,
      locale: input.locale,
      slots: input.slots,
      photo_hashes: hashesOf(input.slots, declared),
    };
    const keys = input.slots.map((s) => tempScanKey(uid, input.scan_id, s as ScanSlot));
    const inserted = await deps.store.insertScan({
      id: input.scan_id,
      userId: uid,
      deviceKey: who.deviceKey,
      tier: pick.tier,
      photoPaths: keys,
      context,
      dhashSigned: signed,
      region,
      currency: region === 'IL' ? 'ILS' : 'USD',
    });
    if (!inserted) return fail(409, 'BAD_REQUEST', 'scan_id already used');

    const loaded = await loadPhotos(providers, uid, input.scan_id, input.slots as ScanSlot[], declared);
    if ('missing' in loaded) {
      await deps.store.updateScan(input.scan_id, { status: 'failed' });
      return fail(400, 'PHOTO_MISSING', `photo ${loaded.missing} missing or does not match its upload hash`);
    }
    const { images } = loaded;

    // Gate 2: Stage A. Any failure → scan failed, never counted (refund by construction).
    let run;
    // The app reads this from its own scan row while it waits ("taking a closer look"). Never delays or fails the scan.
    let marked: Promise<void> = Promise.resolve();
    const onEscalate = () => {
      marked = deps.store.updateScan(input.scan_id, { model_versions: { escalated: true } }).catch((e) => providers.telemetry.error(e, { fn: 'mark_escalated' }));
    };
    try {
      run = await runStageA(
        { primary: providers.vision, fallback: deps.fallbackVision(env), fallbackModel: env.get('AI_VISION_FALLBACK_MODEL') || undefined, onEscalate },
        {
          images,
          ocrText: input.ocr_text ?? undefined,
          barcodeGtin: input.barcode_gtin ?? undefined,
          locale: input.locale,
          questionMode: aiQuestionsOn(env) ? 'ai' : 'driver',
          dhash: input.dhash,
          devScenario: who.devScenario,
        },
      );
    } catch (e) {
      await deps.store.updateScan(input.scan_id, { status: 'failed' });
      providers.telemetry.event('stage_a_failed', { attempts: e instanceof StageAFailedError ? e.attempts.length : 0 });
      return fail(502, 'STAGE_A_FAILED', 'could not identify the item — this scan was not counted');
    }
    await marked; // so it cannot overwrite the final model_versions below
    const a = run.result.stageA;
    const modelVersions = {
      provider: run.result.provider,
      model: run.result.model,
      escalated: run.escalated,
      fallback: run.usedFallback,
      prompt: stageASpec(aiQuestionsOn(env) ? 'ai' : 'driver').version,
      attempts: run.attempts.map((t) => `${t.provider}:${t.model}:${t.ok ? 'ok' : 'err'}`),
    };

    // Gate 3: prohibited / not sellable / junk → stop before any paid comps.
    const gate = guardrailGate(a);
    if (gate) {
      await deps.store.updateScan(input.scan_id, {
        status: 'rejected',
        stage_a: a,
        model_versions: modelVersions,
        ...(gate.reason === 'unsafe' ? { unsafe_delete_at: new Date((deps.now ?? Date.now)() + 86_400_000).toISOString() } : {}),
      });
      if (gate.reason === 'unsafe') deps.background(providers.storage.deletePrefix(`temp-scans/${uid}/${input.scan_id}/`));
      const res: ScanIdentifyResponse = {
        scanId: input.scan_id,
        status: 'rejected',
        cached: false,
        item: identifiedItem(a),
        questions: questionsFor(a, context),
        rejectReason: gate.reason,
        flags: flags(a),
        quota: { source: pick.source as ScanIdentifyResponse['quota']['source'], tier: pick.tier },
      };
      return reply(res);
    }

    const questions = await chooseQuestions(deps, env, providers, a, context);
    await deps.store.updateScan(input.scan_id, { status: 'awaiting_answers', stage_a: a, questions: { key: a.canonical_key, set: questions }, model_versions: modelVersions });
    deps.background(
      prefetchComps(deps, providers, { id: input.scan_id, region, tier: pick.tier, frontKey: keys[0]! }, a, input.barcode_gtin, who.devScenario).catch((e) =>
        providers.telemetry.error(e, { fn: 'prefetchComps' })
      ),
    );

    const res: ScanIdentifyResponse = {
      scanId: input.scan_id,
      status: 'awaiting_answers',
      cached: false,
      item: identifiedItem(a),
      questions,
      rejectReason: null,
      flags: flags(a),
      quota: { source: pick.source as ScanIdentifyResponse['quota']['source'], tier: pick.tier },
    };
    return reply(res);
  });
}

// --- /scan-valuate -------------------------------------------------------------------------------
async function compsFor(deps: ScanDeps, providers: ServerProviders, scan: ScanRow, a: StageA, tier: 'full' | 'lite', devScenario?: string): Promise<StoredComps> {
  const usable = (c: StoredComps | null) => c && c.key === a.canonical_key && (c.tier === tier || tier === 'lite');
  if (usable(scan.comps)) return scan.comps!;
  if (scan.comps === null) {
    // Prefetch still running: poll up to 6s.
    const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    for (let waited = 0; waited < COMPS_POLL_MS; waited += 300) {
      await sleep(300);
      const fresh = await deps.store.getScan(scan.id, scan.user_id);
      if (usable(fresh?.comps ?? null)) return fresh!.comps!;
      if (fresh?.comps && fresh.stage_a && fresh.comps.key === fresh.stage_a.canonical_key && fresh.comps.key !== scan.stage_a?.canonical_key) return fresh.comps; // Lens fix
    }
  }
  return await prefetchComps(deps, providers, { id: scan.id, region: scan.region, tier, frontKey: scan.photo_paths[0]! }, a, scan.context?.barcode_gtin ?? null, devScenario);
}

export function createScanValuateHandler(deps: ScanDeps) {
  return postHandler(deps.resolve, async ({ req, env, providers, raw, body, reply, fail }) => {
    const who = await caller(deps, { req, env, providers, raw });
    if (!who) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = ScanValuateRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const { scan_id: scanId, answers: selected, confirm_label: confirm } = parsed.data;

    const scan = await deps.store.getScan(scanId, who.user.id);
    if (!scan) return fail(404, 'NOT_FOUND', 'scan not found');
    if (scan.status === 'rejected') return fail(409, 'SCAN_REJECTED', 'this item cannot be valued');
    if (!scan.stage_a || (scan.status !== 'awaiting_answers' && scan.status !== 'complete')) return fail(409, 'SCAN_NOT_READY', 'scan is not ready');

    let a = scan.stage_a;
    if (confirm) {
      // "Which model is it?" — the user picked the identity; comps follow it, no extra charge.
      const label = confirm.trim();
      const brand = a.brand && label.toLowerCase().includes(a.brand.toLowerCase()) ? a.brand : null;
      const at = brand ? label.toLowerCase().indexOf(brand.toLowerCase()) : -1;
      const model = at >= 0 ? (label.slice(0, at) + label.slice(at + brand!.length)).trim() || label : label;
      a = {
        ...a,
        brand,
        model,
        variant: null,
        id_confidence: Math.max(a.id_confidence, ESCALATION_THRESHOLD),
        canonical_key: buildCanonicalKey(a.category, brand, model, null),
        search_queries: { en: [label], he: [label] }, // comps must follow the typed name, not the misread one
      };
    }

    // Price the set the user saw, not one rebuilt for a new name.
    const shown = scan.questions ?? { key: scan.stage_a.canonical_key, set: questionsFor(scan.stage_a, scan.context) };
    const adjustFor = (key: string) =>
      resolveAnswers(sameIdentity(shown.key, key) ? shown.set.questions : withoutVersionEffect(shown.set.questions), selected);
    try {
      adjustFor(a.canonical_key);
    } catch (e) {
      if (e instanceof IncompleteAnswersError) return fail(400, 'INCOMPLETE_ANSWERS', e.message);
      throw e;
    }

    const tier = scan.counted ? scan.scan_tier : who.tester ? 'full' : (await deps.store.quotaPick(who.user.id, who.deviceKey ?? scan.device_key, false, who.allowUntrusted))?.tier;
    if (!tier) return fail(402, 'QUOTA_EXHAUSTED', 'no scans left');

    let comps = await compsFor(deps, providers, scan, a, tier, who.devScenario);
    if (!confirm && comps.key !== a.canonical_key) {
      const latest = await deps.store.getScan(scan.id, who.user.id);
      if (latest?.stage_a?.canonical_key === comps.key) a = latest.stage_a; // identity corrected by Lens (same questions)
      else comps = await prefetchComps(deps, providers, { id: scan.id, region: scan.region, tier, frontKey: scan.photo_paths[0]! }, a, scan.context?.barcode_gtin ?? null, who.devScenario);
    }
    const adj = adjustFor(a.canonical_key); // after a Lens fix may have renamed the item
    const nowMs = (deps.now ?? Date.now)();
    const soldLast30d = comps.comps.filter((c) => c.kind === 'tagit_sold' && nowMs - Date.parse(c.observedAt) <= 30 * 86_400_000).length;
    const valuation = computeValuation({
      comps: comps.comps,
      stageA: a,
      answers: adj,
      region: scan.region,
      currency: scan.currency,
      ilsPerUsd: await deps.store.fxIlsPerUsd(),
      nowMs,
      useNewPrice: newPriceOn(env),
      soldLast30d,
    });
    // §9.2: label contradicts the visual model → discard label identity, confidence × 0.8.
    if (a.label_matches_visual_model === 'no') valuation.confidence = Math.round(valuation.confidence * 0.8);

    const p = scan.context?.provenance ?? null;
    const captureTokenValid = !!p?.capture_token && (await deps.store.consumeCaptureToken(p.capture_token, who.user.id));
    const badge = badgeEligibility({
      stageA: a,
      provenance: { source: p?.source ?? 'gallery', captureTokenValid, secondsSinceCapture: p?.seconds_since_capture ?? -1 },
      compsN: valuation.n,
      iqrRatio: valuation.iqrRatio,
      identityConflict: false,
      lensTopTitles: comps.lensTitles.length ? comps.lensTitles : undefined,
    });

    const listingCopy = generateListingCopy({
      brand: a.brand,
      model: a.model,
      variant: a.variant,
      fallbackName: fallbackName(a),
      condition: valuation.effectiveCondition,
      answers: adj.labels,
      region: scan.region,
      isBundle: a.is_bundle,
      photoCount: a.photos_match_same_item ? scan.photo_paths.length : 1,
    });

    const stored = {
      ...valuation,
      badge,
      // Bait-and-switch: personal pricing uses Photo 1; Market publish blocked until retake.
      marketBlocked: !a.photos_match_same_item,
      canonicalKey: a.canonical_key,
    };
    // The identity the price was computed for (typed "Which model is it?" name or Lens fix) is the scan's identity from now on.
    if (a !== scan.stage_a) await deps.store.updateScan(scanId, { stage_a: a });
    let charge;
    try {
      charge = await deps.store.finalize({
        scanId,
        userId: who.user.id,
        deviceKey: who.deviceKey ?? scan.device_key,
        allowUntrusted: who.allowUntrusted,
        tester: who.tester,
        answers: { selected, labels: adj.labels },
        comps,
        valuation: stored,
        listingCopy,
        confidence: valuation.confidence,
      });
    } catch (e) {
      if (e instanceof QuotaExhaustedError) return fail(402, 'QUOTA_EXHAUSTED', 'no scans left');
      throw e;
    }
    providers.telemetry.event('scan_valuated', { source: charge.source, tier: charge.tier, charged: charge.charged, status: valuation.status, cache: comps.cache });

    const res: ScanValuateResponse = {
      scanId,
      item: identifiedItem(a),
      valuation,
      region: scan.region,
      defaultTier: 'fairPrice',
      adjustedFor: adj.labels,
      listingCopy,
      comps: comps.comps
        .filter((c): c is typeof c & { kind: 'tagit_sold' | 'sold' | 'active_used' } => c.kind !== 'new_retail')
        .sort((x, y) => Date.parse(y.observedAt) - Date.parse(x.observedAt))
        .slice(0, 8)
        .map((c) => ({ kind: c.kind, title: c.title, price: c.price, currency: c.currency, observedAt: c.observedAt, url: c.url, source: c.source })),
      quota: { source: charge.source as ScanValuateResponse['quota']['source'], tier: charge.tier, charged: charge.charged },
    };
    return reply({ ...res, badge, marketBlocked: stored.marketBlocked });
  });
}

// --- /scan-save ----------------------------------------------------------------------------------
export function createScanSaveHandler(deps: ScanDeps) {
  return postHandler(deps.resolve, async ({ req, providers, body, reply, fail }) => {
    const user = await deps.auth(req);
    if (!user) return fail(401, 'UNAUTHORIZED', 'sign in first');
    const parsed = ScanSaveRequestSchema.safeParse(body);
    if (!parsed.success) return fail(400, 'BAD_REQUEST', 'scan_id must be a UUID');
    const scan = await deps.store.getScan(parsed.data.scan_id, user.id);
    if (!scan) return fail(404, 'NOT_FOUND', 'scan not found');
    if (scan.status !== 'complete') return fail(409, 'SCAN_NOT_READY', 'value the item first');
    if (scan.in_vault) return reply({ scanId: scan.id, photoKeys: scan.photo_paths });

    const slots = scan.photo_paths.map((k) => k.split('/').pop()!.replace('.webp', '') as ScanSlot);
    const keep = scan.stage_a && !scan.stage_a.photos_match_same_item ? slots.slice(0, 1) : slots;
    const moved: string[] = [];
    for (const slot of keep) {
      const to = userScanKey(user.id, scan.id, slot);
      if (!scan.photo_paths[0]!.startsWith('users/')) await providers.storage.copy(tempScanKey(user.id, scan.id, slot), to);
      moved.push(to);
    }
    await deps.store.updateScan(scan.id, { photo_paths: moved, in_vault: true });
    return reply({ scanId: scan.id, photoKeys: moved });
  });
}
