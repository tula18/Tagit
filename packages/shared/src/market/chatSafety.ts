/**
 * Israeli scam countermeasures for the text-only chat (spec §9.3). Pure detection — the chat screen
 * renders the amber chip per pattern (once per user per pattern), and a DB trigger stores the first
 * pattern on the message for moderation stats.
 */
import { normalizeText } from './moderation.ts';

export type ScamPattern = 'payment' | 'link' | 'overpay';

/** Hosts Tagit itself points people to; everything else in chat gets the link warning. */
export const LINK_ALLOWLIST = ['tagit.app', 'checkcoverage.apple.com'];

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9-]+\.)+(?:com|co\.il|net|org|shop|store|io|me|ly|link|xyz|site|online|app|il)(?:\/[^\s<>"']*)?/gi;
const HEB = '\\u05d0-\\u05ea';
const heb = (t: string) => new RegExp(`(?:^|[^${HEB}])(?:[והבלמשכ]{1,2})?${normalizeText(t).replace(/ /g, '\\s+')}`, 'u');

const PAYMENT = [heb('העברתי'), heb('אישור העברה'), heb('ביט'), heb('פייבוקס'), /(?<![a-z])(?:paybox|transfer(?:red)?)(?![a-z])/, /(?<![a-z])bit(?![a-z])/];
/** "a bit", "little bit", "bit of" are English filler, not the Bit payment app. */
const BIT_FILLER = /(?:\ba\s+bit\b|\blittle\s+bit\b|\bbit\s+(?:of|more|less|late|early)\b)/g;
const OVERPAY = [heb('עודף'), heb('שלחתי יותר'), heb('העברתי יותר'), heb('אשלם יותר'), heb('אעביר יותר'), heb('תחזיר לי את ההפרש'), heb('תחזירי לי את ההפרש'), heb('תחזיר את ההפרש'), /overpa(?:id|y)|sent (?:you )?(?:too much|extra|more than)|send (?:me )?(?:back )?the (?:change|difference)/];

function host(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0]!.toLowerCase();
}

export function findUrls(text: string): string[] {
  return text.match(URL_RE) ?? [];
}

export function isAllowedUrl(url: string): boolean {
  const h = host(url);
  return LINK_ALLOWLIST.some((a) => h === a || h.endsWith(`.${a}`));
}

export function detectScamPatterns(text: string): ScamPattern[] {
  const norm = normalizeText(text).replace(BIT_FILLER, ' ');
  const out: ScamPattern[] = [];
  if (PAYMENT.some((r) => r.test(norm))) out.push('payment');
  if (findUrls(text).some((u) => !isAllowedUrl(u))) out.push('link');
  if (OVERPAY.some((r) => r.test(norm))) out.push('overpay');
  return out;
}

/** Senders whose account is < 7 days old get links masked (fake courier / pay-by-link). */
export const LINK_MASK_ACCOUNT_AGE_DAYS = 7;
export function maskUrls(text: string, placeholder: string): string {
  return text.replace(URL_RE, (u) => (isAllowedUrl(u) ? u : placeholder));
}
