/**
 * Pure scan-flow helpers (unit-tested): capture-step machine, dHash conversion, answer readiness,
 * money formatting and API error → copy mapping. No React / native imports.
 */
import type { QuestionSet } from '@tagit/shared/templates';

export const SLOTS = ['front', 'detail', 'label'] as const;
export type Slot = (typeof SLOTS)[number];
export type SlotState = 'empty' | 'shot' | 'skipped';

export interface CaptureState {
  slots: Record<Slot, SlotState>;
  /** Slot being (re)taken; null when every step is done. */
  current: Slot | null;
}

export const initialCapture = (): CaptureState => ({ slots: { front: 'empty', detail: 'empty', label: 'empty' }, current: 'front' });

const nextOpen = (slots: CaptureState['slots']): Slot | null => SLOTS.find((s) => slots[s] === 'empty') ?? null;

/** Shutter fired for the current slot → advance to the next unfilled step. */
export function afterShot(s: CaptureState): CaptureState {
  if (!s.current) return s;
  const slots = { ...s.slots, [s.current]: 'shot' as const };
  return { slots, current: nextOpen(slots) };
}

/** Steps 2–3 are optional ("Skip"); the front photo never is. */
export function skip(s: CaptureState): CaptureState {
  if (!s.current || s.current === 'front') return s;
  const slots = { ...s.slots, [s.current]: 'skipped' as const };
  return { slots, current: nextOpen(slots) };
}

export const retake = (s: CaptureState, slot: Slot): CaptureState => ({ ...s, current: slot });

export function remove(s: CaptureState, slot: Slot): CaptureState {
  const slots = { ...s.slots, [slot]: 'empty' as const };
  return { slots, current: nextOpen(slots) };
}

export const shotCount = (s: CaptureState) => SLOTS.filter((x) => s.slots[x] === 'shot').length;
export const shotSlots = (s: CaptureState): Slot[] => SLOTS.filter((x) => s.slots[x] === 'shot');
export const canGetPrice = (s: CaptureState) => s.slots.front === 'shot';

/** Pregate dHash (signed int64 decimal) → the API's 16-hex unsigned form. */
export function dhashHex(signedDecimal: string): string {
  return BigInt.asUintN(64, BigInt(signedDecimal)).toString(16).padStart(16, '0');
}

/** Initial answers: the server's pre-selection (● FROM LABEL) or empty. */
export const initialAnswers = (q: QuestionSet): (string | null)[] => [...q.preselected];
export const allAnswered = (a: readonly (string | null)[]) => a.length === 3 && a.every((x) => !!x);

/** "₪1,240" / "$366" — tabular, no decimals (Stage B already rounds). */
export function formatMoney(value: number, currency: 'ILS' | 'USD'): string {
  return `${currency === 'ILS' ? '₪' : '$'}${Math.round(value).toLocaleString('en-US')}`;
}

/** Delta chip suffix for an option ("+₪180" / "+$50"). */
export function deltaLabel(delta: { ILS: number; USD: number } | undefined, currency: 'ILS' | 'USD'): string | null {
  const v = delta?.[currency] ?? 0;
  if (!v) return null;
  return `${v > 0 ? '+' : '−'}${formatMoney(Math.abs(v), currency)}`;
}

export type ScanErrorKey =
  | 'errors.quotaExhausted'
  | 'errors.rateLimited'
  | 'errors.stageAFailure'
  | 'errors.sessionExpired'
  | 'errors.network'
  | 'errors.generic';

export function errorKey(e: unknown): ScanErrorKey {
  const code = (e as { code?: string } | null)?.code;
  const status = (e as { status?: number } | null)?.status;
  if (code === 'QUOTA_EXHAUSTED' || status === 402) return 'errors.quotaExhausted';
  if (code === 'RATE_LIMITED' || status === 429) return 'errors.rateLimited';
  if (code === 'STAGE_A_FAILED') return 'errors.stageAFailure';
  if (code === 'UNAUTHORIZED' || status === 401) return 'errors.sessionExpired';
  if (e instanceof TypeError) return 'errors.network';
  return 'errors.generic';
}
