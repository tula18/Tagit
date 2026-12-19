/**
 * RTL & BiDi rules (spec §4.3).
 * Money is always rendered as an LTR-isolated run so Hebrew text never flips ₪/$ or ranges:
 *   formatMoney(1830, 'ILS') → "\u2066₪1,830\u2069"
 *   formatMoneyRange(1150, 1400, 'ILS') → "\u2066₪1,150–₪1,400\u2069"
 * Pure functions only here (unit-tested); the native direction switch lives in ./direction.ts.
 */
import type { TextStyle, ViewStyle } from 'react-native';

export type Currency = 'ILS' | 'USD';

/** LEFT-TO-RIGHT ISOLATE / POP DIRECTIONAL ISOLATE (spec calls these LRI/PDI, "FSI/PDI" family). */
export const LRI = '\u2066';
export const FSI = '\u2068';
export const PDI = '\u2069';
const EN_DASH = '\u2013';
const MINUS = '\u2212';

export const CURRENCY_SYMBOL: Record<Currency, string> = { ILS: '₪', USD: '$' };

export function isolateLtr(text: string): string {
  return `${LRI}${text}${PDI}`;
}

/** First-strong isolate: lets user-generated text pick its own direction inside the opposite-direction UI. */
export function isolateAuto(text: string): string {
  return `${FSI}${text}${PDI}`;
}

function groupThousands(intDigits: string): string {
  return intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "1,830" / "9.90" — locale-independent (Latin digits, comma grouping) so prices read like a ticker in HE and EN. */
export function formatAmount(amount: number, opts: { decimals?: 'auto' | 0 | 2 } = {}): string {
  if (!Number.isFinite(amount)) throw new RangeError(`formatAmount: non-finite amount ${amount}`);
  const abs = Math.abs(amount);
  const mode = opts.decimals ?? 'auto';
  const decimals = mode === 'auto' ? (Math.round(abs * 100) % 100 === 0 ? 0 : 2) : mode;
  const fixed = abs.toFixed(decimals);
  const [int = '0', frac] = fixed.split('.');
  return frac ? `${groupThousands(int)}.${frac}` : groupThousands(int);
}

function bare(amount: number, currency: Currency, decimals?: 'auto' | 0 | 2): string {
  const sign = amount < 0 ? MINUS : '';
  return `${sign}${CURRENCY_SYMBOL[currency]}${formatAmount(amount, { decimals })}`;
}

/** Isolated money string, e.g. "\u2066₪1,830\u2069". */
export function formatMoney(amount: number, currency: Currency, opts: { decimals?: 'auto' | 0 | 2 } = {}): string {
  return isolateLtr(bare(amount, currency, opts.decimals));
}

/** Isolated range "\u2066₪1,150–₪1,400\u2069" (one isolate around the whole range). */
export function formatMoneyRange(low: number, high: number, currency: Currency): string {
  return isolateLtr(`${bare(low, currency)}${EN_DASH}${bare(high, currency)}`);
}

/** Signed price delta for option sub-labels: "+₪180", "−$40" (isolated). */
export function formatMoneyDelta(delta: number, currency: Currency): string {
  const sign = delta > 0 ? '+' : delta < 0 ? MINUS : '';
  return isolateLtr(`${sign}${CURRENCY_SYMBOL[currency]}${formatAmount(delta)}`);
}

/** Horizontal mirror for directional icons only (chevrons, back arrows). Never logos/shutter/checkmarks/numerals. */
export function mirrorIfRTL(isRTL: boolean): ViewStyle {
  return { transform: [{ scaleX: isRTL ? -1 : 1 }] };
}

/** Text input alignment (§4.3 rule 5). */
export function inputAlign(isRTL: boolean): TextStyle {
  return { textAlign: isRTL ? 'right' : 'left' };
}

/** Phone numbers, prices and emails are always typed LTR. */
export const ltrInput: TextStyle = { writingDirection: 'ltr', textAlign: 'left' };

/** Tracked caps never apply in Hebrew (glyphs would break apart). */
export function trackedLetterSpacing(isRTL: boolean, ltrValue: number): number {
  return isRTL ? 0 : ltrValue;
}
