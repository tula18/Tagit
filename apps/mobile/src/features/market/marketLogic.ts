/** Pure Market helpers (feed chips, time-ago, fair-value bar, WhatsApp link, chat scam chips, vault math). */
import { detectScamPatterns, type ScamPattern } from '@tagit/shared/market';

export const CATEGORY_CHIPS = [
  { key: 'all', categories: null },
  { key: 'tech', categories: 'phones,computers,audio' },
  { key: 'gaming', categories: 'gaming' },
  { key: 'home', categories: 'furniture' },
  { key: 'appliances', categories: 'appliances' },
  { key: 'fashion', categories: 'sneakers_fashion' },
  { key: 'sports', categories: 'bikes_sports' },
] as const;
export type CategoryChip = (typeof CATEGORY_CHIPS)[number]['key'];

export const RADII_KM = [5, 10, 25] as const;
export type RadiusKm = (typeof RADII_KM)[number];

/** i18n key + count for compact "2h" / "3d" metadata. */
export function timeAgo(
  iso: string,
  now: number,
): {
  key: 'market.agoNow' | 'market.agoMin' | 'market.agoHour' | 'market.agoDay';
  count: number;
} {
  const mins = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (mins < 1) return { key: 'market.agoNow', count: 0 };
  if (mins < 60) return { key: 'market.agoMin', count: mins };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { key: 'market.agoHour', count: hours };
  return { key: 'market.agoDay', count: Math.floor(hours / 24) };
}

/** Positive = below fair value. Rounded percent. */
export function pctVsFair(price: number, median: number): number {
  return median > 0 ? Math.round(((median - price) / median) * 100) : 0;
}

export function fairLabel(pct: number): {
  key: 'listing.belowMarket' | 'listing.aboveMarket' | 'listing.atFair';
  pct: number;
} {
  if (pct > 2) return { key: 'listing.belowMarket', pct };
  if (pct < -2) return { key: 'listing.aboveMarket', pct: -pct };
  return { key: 'listing.atFair', pct: 0 };
}

/** Marker positions (0–100, clamped 4–96) on a track spanning 0.7×–1.3× the median. */
export function barPosition(value: number, median: number): number {
  if (median <= 0) return 50;
  const lo = median * 0.7;
  const hi = median * 1.3;
  return Math.max(4, Math.min(96, ((value - lo) / (hi - lo)) * 100));
}

export function waLink(e164: string, text: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

/** Scam patterns present anywhere in the conversation (each chip shown once). */
export function conversationScamPatterns(bodies: string[]): ScamPattern[] {
  const seen = new Set<ScamPattern>();
  for (const b of bodies) for (const p of detectScamPatterns(b)) seen.add(p);
  return (['payment', 'link', 'overpay'] as const).filter((p) => seen.has(p));
}

export function daysLeft(expiresAt: string, now: number): number {
  const ms = Date.parse(expiresAt) - now;
  // Nearest day, so a minute of clock skew never shows "31 days" on a fresh 30-day listing; never 0 while still live.
  return ms <= 0 ? 0 : Math.max(1, Math.round(ms / 86_400_000));
}

/** Publish / renew error code → i18n key. */
export function marketErrorKey(code: string): string {
  const map: Record<string, string> = {
    GATE_ACCOUNT_AGE: 'publish.gateAccountAge',
    GATE_NEEDS_SCAN: 'publish.gateNeedsScan',
    GATE_DEVICE: 'publish.gateDeviceCheck',
    CAP_ACTIVE: 'publish.capActive',
    CAP_DAILY: 'publish.capDaily',
    CAP_FIRST_WEEK: 'publish.capFirstWeek',
    LISTING_REJECTED: 'publish.rejected',
    RETAKE_REQUIRED: 'publish.retakeRequired',
    ALREADY_LISTED: 'publish.alreadyListed',
    AUTH_REQUIRED: 'publish.authRequired',
    RATE_LIMITED: 'errors.rateLimited',
  };
  return map[code] ?? 'errors.generic';
}

export interface VaultItem {
  id: string;
  title: string;
  value: number;
  createdAt: string;
  /** Scan had no used-market prices: show "No estimate" instead of a price. */
  noEstimate?: boolean;
}

export function vaultTotal(items: VaultItem[]): number {
  return items.reduce((s, i) => s + i.value, 0);
}

/** Value added by items saved in the last 30 days (the "this month" delta pill). */
export function monthlyDelta(items: VaultItem[], now: number): number {
  return items.filter((i) => now - Date.parse(i.createdAt) < 30 * 86_400_000).reduce((s, i) => s + i.value, 0);
}

/** The vault is totalled in one currency: the one most saved items use (ties and an empty vault fall back to the display currency). */
export function vaultCurrency<C extends string>(items: { currency: C }[], fallback: C): C {
  const counts = new Map<C, number>();
  for (const i of items) counts.set(i.currency, (counts.get(i.currency) ?? 0) + 1);
  let best = fallback;
  let bestN = counts.get(fallback) ?? 0;
  for (const [c, n] of counts) if (n > bestN) [best, bestN] = [c, n];
  return best;
}

export function topItems(items: VaultItem[], n = 3): VaultItem[] {
  return items.filter((i) => !i.noEstimate).sort((a, b) => b.value - a.value).slice(0, n);
}

/** Initial for avatars (first letter, Hebrew or Latin). */
export function initial(name: string | null | undefined): string {
  return (name ?? '').trim().charAt(0).toUpperCase() || '•';
}

/** Israeli mobile → E.164 ("050-123 4567" / "+972 50 123 4567" → "+972501234567"); null if invalid. */
export function toE164IL(input: string): string | null {
  const d = input.replace(/[\s\-().]/g, '');
  const m = d.match(/^(?:\+?972|0)?(5\d{8})$/);
  return m ? `+972${m[1]}` : null;
}

/** E.164 → local display "050-123-4567". */
export function displayIL(e164: string | null): string {
  const m = e164?.match(/^\+972(5\d)(\d{3})(\d{4})$/);
  return m ? `0${m[1]}-${m[2]}-${m[3]}` : '';
}
