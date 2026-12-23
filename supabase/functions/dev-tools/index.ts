import { createClient } from '@supabase/supabase-js';

import { devCatalog, mockComps } from '../_shared/providers/dev/fixtures.ts';
import { CACHE_TTL_DAYS, COMPS_REV } from '../_shared/scan/comps.ts';

import { denoEnv } from '../_shared/env.ts';
import { bearer } from '../_shared/fn.ts';
import { signDevSsv, signRcWebhook } from '../_shared/billing/signatures.ts';
import { createDevToolsHandler, type DevBilling, type DevSettings, type DevSettingsStore, type MockOAuth, type ResetWhat } from './handler.ts';

/** dev_settings lives in the LOCAL-ONLY seed (supabase/seed/00_dev_tools.sql); service-role access only. */
function supabaseStore(): DevSettingsStore {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const columns = 'scenario, latency_ms, ai_hard_failure, attestation_tier, ad_no_fill, market_region';
  return {
    async get() {
      const { data, error } = await db.from('dev_settings').select(columns).eq('id', true).single();
      if (error) throw error;
      return data as DevSettings;
    },
    async update(patch) {
      const { data, error } = await db
        .from('dev_settings')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', true)
        .select(columns)
        .single();
      if (error) throw error;
      return data as DevSettings;
    },
  };
}

/**
 * Mock Sign in with Apple / Google (dev only). With an anonymous caller the guest is upgraded in place
 * (keeps its scans) to mock-{provider}-{uid8}@tagit.local; otherwise the deterministic
 * mock-{provider}@tagit.local account is created if needed and a one-time magic-link token returned.
 */
const mockOAuth: MockOAuth = async (req, provider) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const jwt = bearer(req);
  const caller = jwt ? (await db.auth.getUser(jwt)).data.user : null;
  if (caller?.is_anonymous) {
    const email = `mock-${provider}-${caller.id.slice(0, 8)}@tagit.local`;
    const { error } = await db.auth.admin.updateUserById(caller.id, {
      email,
      email_confirm: true,
      user_metadata: { mock_provider: provider, full_name: `Mock ${provider === 'apple' ? 'Apple' : 'Google'} User` },
    });
    if (error) throw error;
    return { mode: 'linked' };
  }
  const email = `mock-${provider}@tagit.local`;
  const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { mock_provider: provider } });
  if (created.error && !/already|registered|exists/i.test(created.error.message)) throw created.error;
  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw error;
  return { mode: 'otp', token_hash: data.properties.hashed_token, email };
};

/** Billing simulation: the Dev Menu's events travel the REAL signed path through the local functions. */
function devBilling(): DevBilling {
  const url = Deno.env.get('SUPABASE_URL')!.replace(/\/$/, '');
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const must = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await p;
    if (error) throw new Error(error.message);
  };
  return {
    async callerId(req) {
      const jwt = bearer(req);
      return jwt ? ((await db.auth.getUser(jwt)).data.user?.id ?? null) : null;
    },
    async sendRcEvent(body) {
      const raw = JSON.stringify(body);
      const sig = await signRcWebhook(Deno.env.get('DEV_RC_WEBHOOK_SECRET') ?? '', new TextEncoder().encode(raw), Math.floor(Date.now() / 1000));
      const res = await fetch(`${url}/functions/v1/revenuecat-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-revenuecat-webhook-signature': sig }, body: raw });
      return { status: res.status, ...(await res.json()) };
    },
    async sendSsv(uid, adSession, nowMs) {
      const message = new URLSearchParams({
        ad_network: 'dev-mock',
        ad_unit: 'dev-rewarded',
        custom_data: adSession,
        reward_amount: '1',
        reward_item: 'lite_scan',
        timestamp: String(nowMs),
        transaction_id: `dev-${crypto.randomUUID()}`,
        user_id: uid,
      }).toString();
      const query = await signDevSsv(Deno.env.get('DEV_SSV_SIGNING_SECRET') ?? '', message);
      const res = await fetch(`${url}/functions/v1/admob-ssv?${query}`);
      return { status: res.status, ...(await res.json()) };
    },
    async resetQuotas(uid, what: ResetWhat) {
      const all = what === 'all';
      await must(db.from('scan_quotas').upsert({ user_id: uid }, { onConflict: 'user_id', ignoreDuplicates: true }));
      const patch: Record<string, unknown> = {};
      if (all || what === 'monthly') patch.monthly_free_used = 0;
      if (all || what === 'ad') Object.assign(patch, { ad_views_month: 0, ad_scans_month: 0, ad_lite_balance: 0 });
      if (all || what === 'referral') patch.referral_lite_balance = 0;
      if (all || what === 'pro') Object.assign(patch, { pro_used_month: 0, trial_used: 0 });
      if (all) patch.pack_balance = 0;
      if (all || what === 'price_check') await must(db.from('price_checks').delete().eq('user_id', uid));
      if (Object.keys(patch).length) await must(db.from('scan_quotas').update(patch).eq('user_id', uid));
      if (all || what === 'lifetime') {
        const { data } = await db.from('user_devices').select('device_key').eq('user_id', uid);
        const keys = (data ?? []).map((d) => d.device_key as string);
        if (keys.length) await must(db.from('device_quotas').update({ lifetime_free_used: 0, free_consumed_bit: null, guest_scan_used: false }).in('device_key', keys));
      }
      if (all || what === 'ad') await must(db.from('ad_rewards').delete().eq('user_id', uid));
      if (all || what === 'referral') await must(db.from('referrals').delete().or(`referrer_id.eq.${uid},referee_id.eq.${uid}`));
      if (all || what === 'pro') await must(db.from('pro_devices').delete().eq('user_id', uid));
    },
    async setRegion(uid, region) {
      await must(db.from('scan_quotas').upsert({ user_id: uid, market_region: region }, { onConflict: 'user_id' }));
    },
  };
}

/** Dev Price Check catalog → item_cache (both regions), through the same upsert RPC scans use. */
async function seedCatalog(): Promise<number> {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  let n = 0;
  for (const item of devCatalog()) {
    for (const region of ['IL', 'US'] as const) {
      const currency = region === 'IL' ? 'ILS' : 'USD';
      const comps = mockComps(item.key, region, 'full', Date.now());
      const used = comps.filter((c) => c.kind !== 'new_retail').map((c) => c.price).sort((a, b) => a - b);
      const { error } = await db.rpc('item_cache_upsert', {
        p_key: item.key,
        p_gtin: null,
        p_category: item.category,
        p_region: region,
        p_comps: comps.map((c) => ({ ...c, rev: COMPS_REV })),
        p_currency: currency,
        p_median: used.length ? used[Math.floor(used.length / 2)] : null,
        p_ttl_days: CACHE_TTL_DAYS[item.category] ?? 21,
        p_title: item.title,
      });
      if (error) throw new Error(error.message);
      n++;
    }
  }
  return n;
}

Deno.serve(createDevToolsHandler({ env: denoEnv, store: supabaseStore, mockOAuth, billing: devBilling(), seedCatalog }));
