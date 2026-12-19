/** Global paywall visibility (opened from the quota pill, a 402 QUOTA_EXHAUSTED, Settings, locked comps). */
import { useSyncExternalStore } from 'react';

export type PaywallReason = 'manual' | 'quota_exhausted' | 'locked_comps' | 'price_check_limit';
type State = { open: boolean; reason: PaywallReason };

let state: State = { open: false, reason: 'manual' };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openPaywall(reason: PaywallReason = 'manual') {
  state = { open: true, reason };
  emit();
}

export function closePaywall() {
  state = { ...state, open: false };
  emit();
}

export const getPaywallState = (): State => state;

export function usePaywall(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
