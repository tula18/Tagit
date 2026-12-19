/**
 * RevenueCatBillingAdapter (beta/prod): webhook HMAC verification (§8.2) and the REST v2 fallback
 * entitlement lookup used by /scan-identify when the webhook lags. Exercised live only in Phase 6;
 * unit-tested against locally signed fixtures and a recorded REST response.
 */
import { verifyRcWebhook } from '../../../billing/signatures.ts';
import type { BillingAdapter, WebhookVerification } from '../../types.ts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RevenueCatConfig {
  webhookSecret: string;
  restV2Key: string;
  projectId: string;
  /** RevenueCat entitlement id of "pro" (entl…); blank = any active entitlement counts. */
  proEntitlementId?: string;
  fetch?: FetchLike;
  baseUrl?: string;
  timeoutMs?: number;
}

export class RevenueCatBillingAdapter implements BillingAdapter {
  readonly name = 'RevenueCatBillingAdapter';
  readonly isMock = false;
  constructor(private readonly cfg: RevenueCatConfig) {}

  verifyWebhook(rawBody: Uint8Array, signatureHeader: string | null, nowMs: number): Promise<WebhookVerification> {
    return verifyRcWebhook(this.cfg.webhookSecret, rawBody, signatureHeader, nowMs);
  }

  async fetchActiveEntitlement(appUserId: string): Promise<{ active: boolean; expiresAt: string | null }> {
    const base = (this.cfg.baseUrl ?? 'https://api.revenuecat.com/v2').replace(/\/$/, '');
    const url = `${base}/projects/${encodeURIComponent(this.cfg.projectId)}/customers/${encodeURIComponent(appUserId)}/active_entitlements`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs ?? 2500);
    try {
      const res = await (this.cfg.fetch ?? fetch)(url, { headers: { authorization: `Bearer ${this.cfg.restV2Key}` }, signal: ctrl.signal });
      if (res.status === 404) return { active: false, expiresAt: null };
      if (!res.ok) throw new Error(`revenuecat rest v2 HTTP ${res.status}`);
      const body = (await res.json()) as { items?: { entitlement_id?: string; expires_at?: number | null }[] };
      const items = (body.items ?? []).filter((i) => !this.cfg.proEntitlementId || i.entitlement_id === this.cfg.proEntitlementId);
      if (!items.length) return { active: false, expiresAt: null };
      const lifetime = items.some((i) => i.expires_at == null);
      const max = Math.max(...items.map((i) => i.expires_at ?? 0));
      return { active: true, expiresAt: lifetime ? null : new Date(max).toISOString() };
    } finally {
      clearTimeout(timer);
    }
  }
}
