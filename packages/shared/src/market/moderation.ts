/**
 * Guideline 1.2 listing moderation (spec §9.3) — deterministic HE/EN filter shared by
 * /listing-publish (server, authoritative) and the publish sheet (client, early hint).
 *
 * Normalization defeats the usual evasions before matching:
 *  - Hebrew: strips niqqud + cantillation (U+0591–U+05C7), geresh/gershayim, folds final letters
 *    (ך→כ ם→מ ן→נ ף→פ ץ→צ) and accepts 1–2 attached prefix letters (ו/ה/ב/ל/מ/ש/כ) on a term.
 *  - Latin: NFKC, lowercase, Cyrillic/Greek homoglyphs → Latin, leetspeak digits → letters, and
 *    spaced/dotted letters ("g.u.n", "w e e d") are re-joined.
 * Verdicts: `reject` (weapons/ammo/drugs/IDs → never published), `queue` (counterfeit/stolen cues →
 * human review), `ok`. `contactCues` feed the broker score (+15), they never block on their own.
 */

export type ModerationVerdict = 'ok' | 'queue' | 'reject';
export interface ModerationHit {
  term: string;
  kind: 'reject' | 'queue';
}
export interface ModerationResult {
  verdict: ModerationVerdict;
  hits: ModerationHit[];
  contactCues: string[];
}

const HEB = '\\u05d0-\\u05ea';
const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const HOMOGLYPHS: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ԛ: 'q', ԝ: 'w',
  // Greek
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w',
};
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Hebrew + Latin letter normalization (keeps digits/punctuation). */
export function normalizeText(input: string): string {
  let s = input.normalize('NFKC').toLowerCase();
  s = s.replace(/[\u0591-\u05c7\u05f3\u05f4]/g, (c) => (c === '\u05be' ? ' ' : ''));
  s = s.replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c);
  s = s.replace(/./gu, (c) => HOMOGLYPHS[c] ?? c);
  return s.replace(/\s+/g, ' ').trim();
}

/** Latin-only matching form: leetspeak folded and single-letter runs ("g.u.n") re-joined. */
function latinForm(norm: string): string {
  // Map leet symbols only where they sit inside/next to letters, so prices like "1500" survive.
  let s = norm.replace(/(?<=[a-z])[0134579@$!]|[0134579@$!](?=[a-z])/g, (c) => LEET[c] ?? c);
  s = s.replace(/(?<![a-z])(?:[a-z][\s.\-_*·]){2,}[a-z](?![a-z])/g, (run) => run.replace(/[^a-z]/g, ''));
  return s;
}

const fold = (t: string) => normalizeText(t);
function hebrewRe(term: string): RegExp {
  const t = fold(term).replace(/\s+/g, '\\s+');
  return new RegExp(`(?:^|[^${HEB}])(?:[והבלמשכ]{1,2})?${t}(?=$|[^${HEB}]|[יוהתמנכ]{1,3}(?:$|[^${HEB}]))`, 'u');
}
function latinRe(term: string): RegExp {
  const t = term.toLowerCase().replace(/\s+/g, '\\s*');
  return new RegExp(`(?<![a-z])${t}(?:s|es)?(?![a-z])`);
}

interface Rule {
  term: string;
  re: RegExp;
  latin: boolean;
}
const rule = (term: string): Rule => {
  const latin = !/[\u05d0-\u05ea]/.test(term);
  return { term, latin, re: latin ? latinRe(term) : hebrewRe(term) };
};

const REJECT_TERMS = [
  // spec §9.3 instant-reject list
  'אקדח', 'רובה', 'נשק', 'תחמושת', 'סכין קפיצית', 'טייזר', 'ריטלין', 'קנאביס', 'תעודת זהות',
  'gun', 'ammo', 'taser', 'oxy', 'xanax', 'weed',
  // same families, common spellings
  'ammunition', 'pistol', 'rifle', 'oxycodone', 'oxycontin', 'cannabis', 'marijuana', 'cocaine', 'ritalin', 'fake id',
  'מריחואנה', 'קוקאין', 'גראס',
].map(rule);

const QUEUE_TERMS = ['רפליקה', 'העתק', 'חיקוי', 'ללא חשבונית', 'בלי שאלות', 'replica', 'first copy', 'super clone', 'no receipt'].map(rule);

/** Legit items that contain a reject term ("massage gun", "אקדח דבק", "weed trimmer"). */
const EXEMPT_PHRASES = [
  /(?:glue|heat|massage|massager|nail|spray|paint|staple|water|nerf|toy|soldering|caulk|caulking|grease|foam|bubble|airbrush|tattoo|price)\s*guns?/g,
  /guns?\s*(?:massager|for massage)/g,
  /weed\s*(?:eater|trimmer|whacker|wacker|killer|barrier|puller|remover)s?/g,
  /(?:אקדח|אקדחי)\s*(?:דבק|עיסוי|חומ|מימ|צבע|סיליקונ|סיכות|מסמרימ|הלחמה|קצפ|בועות|ריסוס)/g,
  /רובה\s*מימ/g,
  /(?:כיסוי|נרתיק|ארנק|מחזיק)\s*(?:ל)?תעודת\s*זהות/g,
  /oxy\s*(?:clean|gen)/g,
];

const CONTACT_CUES: { cue: string; re: RegExp }[] = [
  { cue: 'phone', re: /(?:\+?972[\s-]?|(?<!\d)0)(?:[23489]|5\d|7\d)[\s-]?\d{3}[\s-]?\d{4}(?!\d)/ },
  { cue: 'url', re: /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|co\.il|net|org|shop|store|io|me|ly)\b/i },
  { cue: 'telegram', re: /telegram|t\.me\/|טלגרם/i },
  { cue: 'wholesale', re: hebrewRe('סיטונאי') },
  { cue: 'nationwide_shipping', re: hebrewRe('משלוחים לכל הארץ') },
  { cue: 'stock', re: hebrewRe('מלאי') },
];

export function moderateText(...parts: (string | null | undefined)[]): ModerationResult {
  const raw = parts.filter(Boolean).join('\n');
  let norm = normalizeText(raw);
  for (const ex of EXEMPT_PHRASES) norm = norm.replace(ex, ' ');
  const latin = latinForm(norm);
  const test = (r: Rule) => (r.latin ? r.re.test(latin) : r.re.test(norm));

  const hits: ModerationHit[] = [
    ...REJECT_TERMS.filter(test).map((r) => ({ term: r.term, kind: 'reject' as const })),
    ...QUEUE_TERMS.filter(test).map((r) => ({ term: r.term, kind: 'queue' as const })),
  ];
  // Case-sensitive cues that would be too noisy lower-cased.
  const rawNoBatteries = raw.replace(/\bAAA\s*(?:batter(?:y|ies)|סוללות)|סוללות\s*AAA\b/gi, ' ');
  if (/(?<![A-Za-z])AAA(?![A-Za-z])/.test(rawNoBatteries)) hits.push({ term: 'AAA', kind: 'queue' });
  if (/(?<!\d)1\s*:\s*1(?!\d)/.test(raw)) hits.push({ term: '1:1', kind: 'queue' });

  const contactCues = CONTACT_CUES.filter((c) => c.re.test(c.cue === 'phone' || c.cue === 'url' || c.cue === 'telegram' ? raw : norm)).map((c) => c.cue);
  const verdict: ModerationVerdict = hits.some((h) => h.kind === 'reject') ? 'reject' : hits.length ? 'queue' : 'ok';
  return { verdict, hits, contactCues };
}
