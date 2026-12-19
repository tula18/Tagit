/**
 * Launch feature flags for Tagit Market (build-time EXPO_PUBLIC_* + a dev-only live override).
 *
 *   State A  ENABLE_MARKET=false, WAITLIST=false  (v1.0 launch default)  Price Check · Scan · My Stuff
 *   State B  ENABLE_MARKET=false, WAITLIST=true   (pre-Market teaser)   Market (Coming Soon) · Scan · My Stuff
 *   State C  ENABLE_MARKET=true                   (full Market)         Market · Scan · My Stuff
 *
 * Defaults: APP_ENV=dev → Market on (State C) so it stays developed and testable; beta/prod → State A.
 * The Dev Menu override is honoured only when APP_ENV=dev (persisted across reloads).
 * All Market / chat / moderation code stays in the bundle in every state; the flags only gate routes.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppEnv } from '@tagit/shared/env';
import { useSyncExternalStore } from 'react';

import { getClientEnv } from '@/providers/config';

export type MarketMode = 'off' | 'waitlist' | 'live';
export interface MarketFlags {
  enableMarket: boolean;
  enableWaitlist: boolean;
}
export type TabName = 'price' | 'market' | 'index' | 'me';

/** Static reads so Metro inlines them. */
export const rawFlagEnv: Record<'EXPO_PUBLIC_ENABLE_MARKET' | 'EXPO_PUBLIC_ENABLE_MARKET_WAITLIST', string | undefined> = {
  EXPO_PUBLIC_ENABLE_MARKET: process.env.EXPO_PUBLIC_ENABLE_MARKET,
  EXPO_PUBLIC_ENABLE_MARKET_WAITLIST: process.env.EXPO_PUBLIC_ENABLE_MARKET_WAITLIST,
};

export function parseFlag(raw: string | undefined, fallback: boolean): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(v)) return true;
  if (['false', '0', 'no', 'off'].includes(v)) return false;
  return fallback;
}

export function resolveFlags(appEnv: AppEnv, raw: typeof rawFlagEnv): MarketFlags {
  return {
    enableMarket: parseFlag(raw.EXPO_PUBLIC_ENABLE_MARKET, appEnv === 'dev'),
    enableWaitlist: parseFlag(raw.EXPO_PUBLIC_ENABLE_MARKET_WAITLIST, false),
  };
}

export function marketMode(f: MarketFlags): MarketMode {
  if (f.enableMarket) return 'live';
  return f.enableWaitlist ? 'waitlist' : 'off';
}

/** Bottom-bar order per state (Scan stays the centre FAB). */
export function tabsFor(mode: MarketMode): TabName[] {
  return mode === 'off' ? ['price', 'index', 'me'] : ['market', 'index', 'me'];
}

/** Price Check sits at the top of the Scan screen as [Camera | Price Check] whenever it is not a tab. */
export const priceCheckInScan = (mode: MarketMode) => mode !== 'off';

/** Market feed, listings, chat, publishing and My Listings exist only in State C. */
export const marketRoutesEnabled = (mode: MarketMode) => mode === 'live';

// ---------------------------------------------------------------------------------------------
// Runtime store (env defaults + dev override)
// ---------------------------------------------------------------------------------------------

const OVERRIDE_KEY = 'tagit.devFlags';
const listeners = new Set<() => void>();
let override: Partial<MarketFlags> | null = null;
let base: MarketFlags | null = null;
let current: MarketFlags | null = null;

// Local preview override: Dev Menu (dev) and Staging tools (staging). Ignored in beta/prod builds.
const isDev = () => getClientEnv().appEnv === 'dev' || getClientEnv().appEnv === 'staging';

function compute(): MarketFlags {
  base ??= resolveFlags(getClientEnv().appEnv, rawFlagEnv);
  return isDev() && override ? { ...base, ...override } : base;
}

export function getMarketFlags(): MarketFlags {
  current ??= compute();
  return current;
}

export const getMarketMode = (): MarketMode => marketMode(getMarketFlags());

function emit() {
  current = compute();
  listeners.forEach((l) => l());
}

/** Dev Menu / Staging tools: live-preview the three states. No-op in beta/prod. */
export async function setDevFlagOverride(patch: Partial<MarketFlags> | null): Promise<void> {
  if (!isDev()) return;
  override = patch === null ? null : { ...override, ...patch };
  emit();
  await (override ? AsyncStorage.setItem(OVERRIDE_KEY, JSON.stringify(override)) : AsyncStorage.removeItem(OVERRIDE_KEY));
}

/** Restores the persisted preview override at startup (dev / staging only). */
export async function loadDevFlagOverride(): Promise<void> {
  if (!isDev()) return;
  try {
    const raw = await AsyncStorage.getItem(OVERRIDE_KEY);
    override = raw ? (JSON.parse(raw) as Partial<MarketFlags>) : null;
  } catch {
    override = null;
  }
  emit();
}

export const hasDevFlagOverride = () => isDev() && override !== null;

export function useMarketFlags(): MarketFlags {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getMarketFlags,
  );
}

export const useMarketMode = (): MarketMode => marketMode(useMarketFlags());

/** Staging-tools names for the same preview override (dev + staging only; no-op in beta/prod). */
export const setFlagOverride = setDevFlagOverride;
export const hasFlagOverride = hasDevFlagOverride;
