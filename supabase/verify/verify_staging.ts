/**
 * `pnpm verify:staging` — Phase 6A Verification Gate (APP_ENV=staging, zero-card cloud staging).
 *
 * Runs end to end against the Supabase Cloud project in .env.staging, as a throwaway guest:
 *   config (APP_ENV=staging, zero mock adapters) → auth (anonymous + RLS) → auth providers →
 *   real photo → Supabase Storage → Stage A (live AI vision) → live comps → Stage B valuation →
 *   Price Check (live comps, no photo) → storage-gc (24h temp cleanup) → Expo push → Sentry / PostHog →
 *   account delete (DB + storage wipe). Not-connected card/store services are listed as SKIPPED.
 *
 * Usage: pnpm verify:staging -- --photo path/to/item.jpg     (or VERIFY_PHOTO=...; jpg/png/webp; needs ffmpeg
 *        for non-WebP or large photos). Exit code 1 if any row FAILs. Never prints secret values.
 */
import { env, has, http, HttpError, Report, sha256Hex } from './lib.ts';

const SUPABASE_URL = env('SUPABASE_URL') || env('EXPO_PUBLIC_SUPABASE_URL');
const ANON = env('EXPO_PUBLIC_SUPABASE_ANON_KEY');
const fn = (name: string) => `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${name}`;
const MAX_UPLOAD = 614_400;
const STABLE_ID = `verify-${crypto.randomUUID().slice(0, 18)}`;

function arg(name: string): string {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? (Deno.args[i + 1] ?? '') : '';
}

async function ffmpeg(args: string[]): Promise<Uint8Array> {
  const out = await new Deno.Command('ffmpeg', { args: ['-v', 'error', ...args], stdout: 'piped', stderr: 'piped' }).output().catch(() => {
    throw new Error('ffmpeg not found on PATH (needed to convert the photo to WebP): install it, or pass a WebP under 600 KB');
  });
  if (!out.success) throw new Error(`ffmpeg failed: ${new TextDecoder().decode(out.stderr).slice(0, 200)}`);
  return out.stdout;
}

/** Photo → WebP ≤ 600 KB (longest side 1280) + 9×8 dHash, same contract as the app's pre-upload step. */
async function preparePhoto(path: string): Promise<{ webp: Uint8Array; dhash: string }> {
  const raw = await Deno.readFile(path).catch(() => {
    throw new Error(`photo not found: ${path}`);
  });
  const isWebp = raw.length > 12 && new TextDecoder().decode(raw.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(raw.slice(8, 12)) === 'WEBP';
  let webp: Uint8Array = raw;
  if (!isWebp || raw.length > MAX_UPLOAD) {
    for (const q of [80, 65, 50]) {
      webp = await ffmpeg(['-i', path, '-vf', "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease", '-c:v', 'libwebp', '-quality', String(q), '-f', 'webp', 'pipe:1']);
      if (webp.length <= MAX_UPLOAD) break;
    }
  }
  if (webp.length > MAX_UPLOAD) throw new Error('photo is still over 600 KB after re-encoding');
  let dhash = '0123456789abcdef';
  try {
    const g = await ffmpeg(['-i', path, '-vf', 'scale=9:8,format=gray', '-f', 'rawvideo', 'pipe:1']);
    let bits = 0n;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) bits = (bits << 1n) | (g[r * 9 + c]! > g[r * 9 + c + 1]! ? 1n : 0n);
    dhash = bits.toString(16).padStart(16, '0');
  } catch {
    /* WebP passed through without ffmpeg: any valid dHash works for a one-off scan */
  }
  return { webp, dhash };
}

interface Session {
  token: string;
  userId: string;
}

function headers(s?: Session, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: ANON,
    authorization: `Bearer ${s?.token ?? ANON}`,
    'content-type': 'application/json',
    'x-tagit-platform': 'android',
    'x-tagit-device': STABLE_ID,
    ...extra,
  };
}

const call = <T>(name: string, body: unknown, s?: Session) =>
  http<T>(name, fn(name), { method: 'POST', headers: headers(s), body: JSON.stringify(body) }, 90_000);

async function main(): Promise<number> {
  const report = new Report();
  console.log(`Tagit verify:staging → ${SUPABASE_URL || '(SUPABASE_URL not set)'}\n`);
  if (!SUPABASE_URL || !ANON) {
    report.add('config', 'FAIL', 'set SUPABASE_URL + EXPO_PUBLIC_SUPABASE_ANON_KEY in .env.staging');
    return report.print('Phase 6A — verify:staging');
  }

  // 1. Config: the server is staging and reports zero mock adapters.
  let skipped: string[] = [];
  const configOk = await report.check('config', async () => {
    const st = await http<{ app_env: string; adapters: Record<string, { name: string; isMock: boolean }>; services: { live: string[]; skipped: string[] } | null }>(
      'service-status',
      fn('service-status'),
      { headers: headers() },
    );
    if (st.app_env !== 'staging') throw new Error(`server APP_ENV=${st.app_env}, expected staging`);
    const mocks = Object.entries(st.adapters).filter(([, a]) => a.isMock).map(([k, a]) => `${k}=${a.name}`);
    if (mocks.length) throw new Error(`mock adapters active: ${mocks.join(', ')}`);
    skipped = st.services?.skipped ?? [];
    return `APP_ENV=staging · zero mocks · live: ${st.services?.live.join(', ')}`;
  });
  if (!configOk) return report.print('Phase 6A — verify:staging');

  // 2. Supabase Auth: anonymous guest + RLS (a user only ever sees their own profile row).
  let session: Session | null = null;
  await report.check('supabase-auth', async () => {
    const r = await http<{ access_token: string; user: { id: string; is_anonymous?: boolean } }>('anonymous sign-in', `${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: ANON, 'content-type': 'application/json' },
      body: JSON.stringify({ data: {} }),
    });
    session = { token: r.access_token, userId: r.user.id };
    const rows = await http<{ id: string }[]>('profiles (RLS)', `${SUPABASE_URL}/rest/v1/profiles?select=id`, { headers: headers(session) });
    if (rows.some((p) => p.id !== r.user.id)) throw new Error('RLS leak: other users’ profiles are readable');
    return `anonymous guest signed in · RLS ok (${rows.length} own profile row)`;
  });

  await report.check('auth-providers', async () => {
    const s = await http<{ external: Record<string, boolean> }>('auth settings', `${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: ANON } });
    const on = (k: string) => s.external[k] === true;
    if (!on('email')) throw new Error('Email (magic link) provider is OFF');
    if (!on('anonymous_users')) throw new Error('Anonymous sign-ins are OFF');
    if (on('phone')) throw new Error('Phone/SMS provider is ON (zero-SMS-OTP is a locked decision)');
    const google = on('google');
    if (!google && has('GOOGLE_OAUTH_WEB_CLIENT_ID')) throw new Error('GOOGLE_OAUTH_WEB_CLIENT_ID is set but the Google provider is OFF in Supabase');
    return `email magic link + anonymous on · SMS off · google ${google ? 'on (finish the sign-in on a device)' : 'not connected yet'}`;
  });

  // 3–5. Real photo → Supabase Storage → Stage A (live vision) → comps → Stage B valuation.
  const photo = arg('photo') || env('VERIFY_PHOTO');
  let scanId: string | null = null;
  if (!session) {
    report.add('scan pipeline', 'FAIL', 'skipped: no session (auth failed)');
  } else if (!photo) {
    report.add('storage+vision', 'FAIL', 'no photo: run `pnpm verify:staging -- --photo <item.jpg>` (any clear photo of an item you could sell)');
  } else {
    const s: Session = session;
    const prepared = await preparePhoto(photo).catch((e) => (report.add('photo', 'FAIL', (e as Error).message), null));
    if (prepared) {
      scanId = crypto.randomUUID();
      // Register the test device like the app does (challenge → register, no Play Integrity token in 6A →
      // trust "unverified"). Without it the server has no device row and gives the guest no scan.
      const trust = await (async () => {
        const { nonce } = await call<{ nonce: string }>('attestation-challenge', { purpose: 'attest' }, s);
        const r = await call<{ trust: string }>('attestation-register', { nonce, platform: 'android', stable_id: STABLE_ID, token: null, key_id: null, device_check_token: null }, s);
        return r.trust;
      })().catch((e) => (report.add('device-register', 'FAIL', (e as Error).message), null));
      const stored = trust && await report.check('supabase-storage', async () => {
        const up = await call<{ upload: { url: string; method: string; headers: Record<string, string> }; key: string }>(
          'upload-url',
          { scan_id: scanId, slot: 'front', content_length: prepared.webp.length, sha256_hex: await sha256Hex(prepared.webp) },
          s,
        );
        const put = await fetch(up.upload.url, { method: 'PUT', headers: up.upload.headers, body: new Uint8Array(prepared.webp) });
        await put.body?.cancel();
        if (!put.ok) throw new Error(`signed upload PUT failed: HTTP ${put.status}`);
        return `signed upload → ${up.key.split('/').slice(0, 1)}/… in stg-temp-scans (${Math.round(prepared.webp.length / 1024)} KB WebP)`;
      });
      type Identify = { status: string; item: { title: { en: string }; idConfidence: number; category: string }; rejectReason: string | null; questions: { questions: { options: { id: string }[] }[] }; quota: { tier: string } };
      let ident: Identify | null = null;
      if (stored) {
        await report.check(`vision (${env('AI_VISION_PROVIDER') || 'anthropic'})`, async () => {
          ident = await call<Identify>('scan-identify', { scan_id: scanId, slots: ['front'], dhash: prepared.dhash, provenance: null, ocr_text: null, barcode_gtin: null, locale: 'en' }, s);
          if (ident.status === 'rejected') throw new Error(`photo rejected by Stage A (${ident.rejectReason}); try a clear photo of a sellable item`);
          return `“${ident.item.title.en}” · ${ident.item.category} · confidence ${ident.item.idConfidence.toFixed(2)} · ${ident.quota.tier} scan`;
        });
      }
      if (ident) {
        const id: Identify = ident;
        type Valuate = { valuation: { status: string; currency: string; quickSale: number; fairPrice: number; topDollar: number; proof: string; n: number; demandScore: number }; comps: { source: string; kind: string }[] };
        let val: Valuate | null = null;
        await report.check('comps (live)', async () => {
          val = await call<Valuate>('scan-valuate', { scan_id: scanId, answers: id.questions.questions.map((q) => q.options[0]!.id) as [string, string, string] }, s);
          const bySource = val.comps.reduce<Record<string, number>>((m, c) => ((m[c.source] = (m[c.source] ?? 0) + 1), m), {});
          // Per-vendor outcome the server stored with the scan (own row via RLS): shows *why* a vendor gave nothing.
          const row = await http<{ comps_json: { sources?: { name: string; ok: boolean; count: number; error?: string }[] } | null }[]>(
            'scans',
            `${SUPABASE_URL}/rest/v1/scans?id=eq.${scanId}&select=comps_json`,
            { method: 'GET', headers: headers(s) },
            15_000,
          ).catch(() => []);
          const vendors = (row[0]?.comps_json?.sources ?? []).map((v) => `${v.name} ${v.ok ? v.count : `✗ ${v.error ?? 'failed'}`}`).join(', ');
          if (!val.comps.length) return { status: 'FAIL', detail: `no used-market comps · vendors: ${vendors || 'n/a'}` };
          return Object.entries(bySource).map(([k, n]) => `${k} ${n}`).join(' · ');
        });
        if (val) {
          const v: Valuate['valuation'] = (val as Valuate).valuation;
          report.add(
            'valuation (Stage B)',
            v.status === 'ok' ? 'LIVE' : 'FAIL',
            v.status === 'ok'
              ? `${v.currency} ${v.quickSale} / ${v.fairPrice} / ${v.topDollar} · proof=${v.proof} (${v.proof === 'sold' ? 'sold comps' : 'Market estimate · Active listings'}) · n=${v.n} · demand ${v.demandScore}`
              : `status=${v.status}: too few comps for this item; try a more common item`,
          );
        }
      }
    }
  }

  // 6. Price Check: no photo, Stage A skipped, live comps → 3 tiers + verdict.
  if (session) {
    const s: Session = session;
    await report.check('price-check', async () => {
      type Pc = { item: { title: string; source: string }; currency: string; valuations: Record<string, { status: string; quickSale: number; fairPrice: number; topDollar: number; demandScore: number }>; verdict: { kind: string } | null; usage: { remaining: number; limit: number } };
      const r = await call<Pc>('price-check', { query: 'Apple iPhone 13 128GB', condition: 'good', asking_price: 1500 }, s);
      const g = r.valuations.good!;
      if (g.status !== 'ok') return { status: 'FAIL', detail: `status=${g.status} for “${r.item.title}” (comps vendors returned too little)` };
      return `“${r.item.title}” ${r.currency} ${g.quickSale}/${g.fairPrice}/${g.topDollar} · verdict ${r.verdict?.kind ?? '-'} · demand ${g.demandScore} · ${r.usage.remaining}/${r.usage.limit} left`;
    });
  }

  // 7. storage-gc: the staging stand-in for the R2 24h lifecycle rule (pg_cron runs it hourly).
  await report.check('storage-gc (24h)', async () => {
    if (!has('STAGING_CRON_SECRET')) throw new Error('STAGING_CRON_SECRET not set (run pnpm staging:setup)');
    const r = await http<{ removed: number }>('storage-gc', fn('storage-gc'), { method: 'POST', headers: { 'x-cron-secret': env('STAGING_CRON_SECRET') } });
    return `cleanup ran (${r.removed} expired temp photos removed) · hourly pg_cron job set by staging:setup`;
  });

  // 8. Expo push API reachable (a deliberately invalid token must come back as a ticket error, not a transport error).
  await report.check('expo-push', async () => {
    const r = await http<{ data: { status: string }[] }>('expo push', 'https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', ...(has('EXPO_ACCESS_TOKEN') ? { authorization: `Bearer ${env('EXPO_ACCESS_TOKEN')}` } : {}) },
      body: JSON.stringify([{ to: 'ExponentPushToken[verify-staging-invalid]', title: 'verify', body: 'verify' }]),
    });
    return `push API reachable (test ticket: ${r.data[0]?.status ?? 'n/a'})${has('EAS_PROJECT_ID') ? '' : ' · set EAS_PROJECT_ID for device tokens'}`;
  });

  // 9. Client telemetry (keys are public; events are tagged verify_staging).
  await report.check('sentry', async () => {
    const dsn = env('EXPO_PUBLIC_SENTRY_DSN');
    if (!dsn) return { status: 'SKIPPED', detail: 'EXPO_PUBLIC_SENTRY_DSN not set' };
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\//, '');
    const eventId = crypto.randomUUID().replace(/-/g, '');
    const envelope = [JSON.stringify({ event_id: eventId, dsn }), JSON.stringify({ type: 'event' }), JSON.stringify({ event_id: eventId, message: 'verify:staging', level: 'info', environment: 'staging', platform: 'other' })].join('\n');
    await http('sentry envelope', `${u.protocol}//${u.host}/api/${project}/envelope/?sentry_key=${u.username}&sentry_version=7`, { method: 'POST', body: envelope });
    return `test event accepted (${u.host})`;
  });
  await report.check('posthog', async () => {
    const key = env('EXPO_PUBLIC_POSTHOG_KEY');
    if (!key) return { status: 'SKIPPED', detail: 'EXPO_PUBLIC_POSTHOG_KEY not set' };
    const host = (env('EXPO_PUBLIC_POSTHOG_HOST') || 'https://eu.i.posthog.com').replace(/\/$/, '');
    await http('posthog capture', `${host}/capture/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: key, event: 'verify_staging', distinct_id: STABLE_ID }) });
    return `test event accepted (${new URL(host).host})`;
  });

  // 10. Account delete: DB rows + storage objects for the throwaway guest.
  if (session) {
    const s: Session = session;
    await report.check('account-delete', async () => {
      const r = await call<{ deleted: boolean; storage_objects_removed: number }>('account-delete', { confirm: 'DELETE' }, s);
      if (!r.deleted) throw new Error('account not deleted');
      return `test guest deleted · ${r.storage_objects_removed} storage object(s) wiped`;
    });
  }

  // Not-connected card/store services (Phase 6B).
  // Zero-card services belong to 6A: a SKIPPED one just has no key yet. The rest connect in 6B.
  const ZERO_CARD = new Set(['serper', 'ebay', 'scrapingdog', 'searchapi']);
  for (const name of skipped) {
    const id = name.split(' ')[0]!;
    const why = name.includes('(') ? name.slice(name.indexOf('(') + 1, -1) : ZERO_CARD.has(id) ? 'Phase 6A: no key in .env.staging yet' : 'connects in Phase 6B';
    report.add(id, 'SKIPPED', why);
  }

  return report.print('Phase 6A — verify:staging (APP_ENV=staging, zero-card)');
}

const fails = await main().catch((e) => {
  console.error(e instanceof HttpError ? e.message : e);
  return 1;
});
Deno.exit(fails ? 1 : 0);
