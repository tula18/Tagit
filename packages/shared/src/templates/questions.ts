/**
 * Modular per-item 3-tap questions (spec §7.3): 8 deterministic category templates + AI spec slot.
 * Multipliers/deltas are the §7.3 values; EN/HE option copy follows reference/tagit-ui-prototype.html
 * where the prototype has the option, otherwise new copy in the same voice.
 */
import type { AnswerAdjustment, Category, Currency } from '../pricing/types.ts';

export interface Bilingual {
  en: string;
  he: string;
}

export interface QuestionOption {
  id: string;
  label: Bilingual;
  /** Condition-type multiplier (×). */
  multiplier?: number;
  /** Flat spec delta per currency (e.g. Disc Edition +₪180 / +$50). */
  delta?: Record<Currency, number>;
  /** For-parts / empty-box style answer: disables the comp relevance exclusion. */
  parts?: boolean;
}

export interface Question {
  id: string;
  title: Bilingual;
  /** `ai_spec` = written by the AI: a Stage A `missing_price_driver` in slot 1, or a whole AI set (aiQuestions.ts). */
  source: 'template' | 'ai_spec';
  /** Set on AI-written questions only. A `version` answer is about the model, not its condition. */
  kind?: 'version' | 'function' | 'cosmetic' | 'included';
  options: QuestionOption[];
}

/** Stage A `missing_price_driver` (§7.2). */
export interface MissingPriceDriver {
  id: string;
  label_en: string;
  label_he: string;
  /**
   * Label/barcode auto-select hint. Format: `value:regex` entries joined by ` || `, e.g.
   * `disc:CFI-20\d{2}A || digital:CFI-20\d{2}B`. The first entry whose regex matches the
   * on-device OCR / barcode text pre-selects that option ("● FROM LABEL").
   */
  ocr_pattern_hint: string | null;
  options: { value: string; label_en: string; label_he: string; delta_ils: number; delta_usd: number; multiplier: number }[];
}

const L = (en: string, he: string): Bilingual => ({ en, he });
const m = (id: string, en: string, he: string, multiplier: number, parts = false): QuestionOption => ({
  id,
  label: L(en, he),
  multiplier,
  ...(parts ? { parts } : {}),
});
const d = (id: string, en: string, he: string, ils: number, usd: number): QuestionOption => ({
  id,
  label: L(en, he),
  ...(ils || usd ? { delta: { ILS: ils, USD: usd } } : {}),
});
const q = (id: string, title: Bilingual, options: QuestionOption[]): Question => ({ id, title, source: 'template', options });

const WORKS = (minorEn: string, minorHe: string, minorMul: number, partsMul: number, partsEn = 'For parts', partsHe = 'לחלקים') =>
  [m('great', 'Works great', 'עובד מצוין', 1.0), m('minor', minorEn, minorHe, minorMul), m('parts', partsEn, partsHe, partsMul, true)];

const PHONE_COMPUTER: [Question, Question, Question] = [
  // Slot 1 fallback when no AI spec (§7.3 "Screen/Body"; multipliers are an ASSUMPTIONS.md entry).
  q('screen_body', L('Screen & Body', 'מסך וגוף'), [
    m('flawless', 'Flawless', 'ללא שריטות', 1.08),
    m('light', 'Light scratches', 'שריטות קלות', 1.0),
    m('visible', 'Visible scratches / dents', 'שריטות או מכות בולטות', 0.85),
  ]),
  q('function_battery', L('Function & Battery', 'תפקוד וסוללה'), WORKS('Weak battery or minor issue', 'סוללה חלשה או תקלה קלה', 0.78, 0.32, 'Cracked / For parts', 'סדוק / לחלקים')),
  q('extras', L('Extras', 'נלווים'), [m('box', 'Box + Charger', 'קופסה + מטען', 1.05), m('device', 'Device only', 'המכשיר בלבד', 1.0)]),
];

export const CATEGORY_TEMPLATES: Record<Category, [Question, Question, Question]> = {
  phones: PHONE_COMPUTER,
  computers: PHONE_COMPUTER,
  audio: [
    q('sound_battery', L('Sound & Battery', 'סאונד וסוללה'), WORKS('Minor issue', 'בעיה קלה', 0.72, 0.3)),
    q('pads_body', L('Ear pads & Body', 'כריות וגוף'), [
      m('likenew', 'Like New', 'כמו חדש', 1.1),
      m('light', 'Light wear', 'בלאי קל', 1.0),
      m('scuffs', 'Visible scuffs / weak battery', 'שריטות בולטות / סוללה חלשה', 0.75),
    ]),
    q('extras', L('Extras', 'נלווים'), [
      m('box', 'Box + Case/Tips', 'קופסה + נרתיק/סיליקונים', 1.06),
      m('case', 'Case + Item', 'נרתיק + הפריט', 1.0),
      m('single', 'Single bud / Case only', 'אוזנייה אחת / קייס בלבד', 0.48, true),
    ]),
  ],
  gaming: [
    // Slot 1 fallback when no Edition spec (ASSUMPTIONS.md).
    q('cosmetic', L('Cosmetic wear', 'מצב חיצוני'), [
      m('likenew', 'Like New', 'כמו חדש', 1.08),
      m('light', 'Light wear', 'בלאי קל', 1.0),
      m('heavy', 'Heavy wear', 'בלאי כבד', 0.85),
    ]),
    q('condition', L('Condition', 'מצב'), WORKS('Noisy fan / minor issue', 'מאוורר רועש / תקלה קלה', 0.8, 0.32)),
    q('controllers', L('Controllers', 'שלטים'), [
      d('two', '2 Controllers', '2 שלטים', 160, 45),
      d('one', '1 Controller', 'שלט אחד', 0, 0),
      d('none', 'Console only', 'קונסולה בלבד', -140, -40),
    ]),
  ],
  appliances: [
    q('works', L('Works fully?', 'עובד באופן מלא?'), WORKS('Needs descaling / minor fix', 'צריך ניקוי אבנית / תיקון קל', 0.72, 0.3)),
    q('cosmetic', L('Cosmetic wear', 'מצב חיצוני'), [
      m('likenew', 'Like New', 'כמו חדש', 1.08),
      m('light', 'Light wear', 'בלאי קל', 1.0),
      m('heavy', 'Heavy wear', 'בלאי כבד', 0.8),
    ]),
    q('attachments', L('Attachments & Parts', 'אביזרים וחלקים'), [
      m('all', 'All attachments', 'כל האביזרים', 1.05),
      m('main', 'Main unit only', 'היחידה הראשית בלבד', 0.92),
    ]),
  ],
  sneakers_fashion: [
    q('wear', L('Wear level', 'רמת שימוש'), [
      m('deadstock', 'Deadstock / New with tags', 'חדש עם תוויות', 1.18),
      m('worn_few', 'Worn 1–3x', 'נעל 1–3 פעמים', 1.0),
      m('worn', 'Visible creasing / wear', 'קמטים או בלאי נראה', 0.74),
    ]),
    q('box', L('Original Box / Receipt', 'קופסה / קבלה מקורית'), [
      m('box_receipt', 'Box + Receipt', 'קופסה + קבלה', 1.08),
      m('box', 'Box only', 'קופסה בלבד', 1.0),
      m('none', 'No box', 'בלי קופסה', 0.9),
    ]),
    q('size', L('Size demand', 'ביקוש למידה'), [
      m('common', 'Common size', 'מידה נפוצה', 1.0),
      m('rare', 'Rare / edge size', 'מידה נדירה / קיצונית', 0.88),
    ]),
  ],
  bikes_sports: [
    q('mechanical', L('Mechanical state', 'מצב מכני'), [
      m('ready', 'Ride-ready', 'מוכן לרכיבה', 1.0),
      m('tuneup', 'Needs tune-up / tires', 'צריך כיוון / צמיגים', 0.8),
      m('repair', 'Needs repair', 'צריך תיקון', 0.45),
    ]),
    q('frame', L('Frame & Body', 'שלדה וגוף'), [
      m('likenew', 'Like New', 'כמו חדש', 1.1),
      m('light', 'Light scratches', 'שריטות קלות', 1.0),
      m('heavy', 'Heavy scuffs', 'שריטות כבדות', 0.82),
    ]),
    q('extras', L('Extras', 'נלווים'), [m('acc', 'Accessories included', 'כולל אביזרים', 1.06), m('item', 'Item only', 'הפריט בלבד', 1.0)]),
  ],
  furniture: [
    q('structure', L('Structural condition', 'מצב כללי'), [
      m('solid', 'Solid / Like New', 'יציב / כמו חדש', 1.08),
      m('marks', 'Minor marks', 'סימנים קלים', 1.0),
      m('stains', 'Stains / scratches', 'כתמים / שריטות', 0.72),
    ]),
    q('assembly', L('Assembly', 'פירוק והרכבה'), [
      m('ready', 'Ready for pickup', 'מוכן לאיסוף', 1.0),
      m('disassembly', 'Needs disassembly', 'צריך פירוק', 0.94),
    ]),
    q('home', L('Pet / Smoke-free', 'ללא חיות / עישון'), [
      m('free', 'Smoke & pet free', 'בית ללא עישון וחיות', 1.03),
      m('standard', 'Standard', 'רגיל', 1.0),
    ]),
  ],
  general: [
    q('function', L('Functionality', 'תפקוד'), WORKS('Minor issue', 'בעיה קלה', 0.75, 0.32)),
    q('cosmetic', L('Cosmetic', 'מצב חיצוני'), [
      m('likenew', 'Like New', 'כמו חדש', 1.1),
      m('good', 'Good', 'טוב', 1.0),
      m('fair', 'Fair', 'סביר', 0.78),
    ]),
    q('extras', L('Extras', 'נלווים'), [
      m('box', 'Original box + extras', 'קופסה מקורית + נלווים', 1.06),
      m('item', 'Item only', 'הפריט בלבד', 1.0),
    ]),
  ],
};

export function driverToQuestion(driver: MissingPriceDriver): Question {
  return {
    id: driver.id,
    title: L(driver.label_en, driver.label_he),
    source: 'ai_spec',
    options: driver.options.map((o) => ({
      id: o.value,
      label: L(o.label_en, o.label_he),
      ...(o.multiplier !== 1 ? { multiplier: o.multiplier } : {}),
      ...(o.delta_ils || o.delta_usd ? { delta: { ILS: o.delta_ils, USD: o.delta_usd } } : {}),
    })),
  };
}

/** Parses the `value:regex || value:regex` hint and returns the first option id whose regex matches. */
export function matchOcrHint(hint: string | null, ocrText: string | null, optionIds: readonly string[]): string | null {
  if (!hint || !ocrText) return null;
  for (const entry of hint.split('||')) {
    const sep = entry.indexOf(':');
    if (sep < 1) continue;
    const value = entry.slice(0, sep).trim();
    if (!optionIds.includes(value)) continue;
    try {
      if (new RegExp(entry.slice(sep + 1).trim(), 'i').test(ocrText)) return value;
    } catch {
      // Malformed AI-supplied regex: ignore the entry, never throw.
    }
  }
  return null;
}

export interface QuestionSet {
  questions: [Question, Question, Question];
  /** Pre-selected answers (slot 1 when label OCR/barcode matched the AI spec hint). */
  preselected: [string | null, string | null, string | null];
  /** Slot 1 was auto-selected from the label → render "● FROM LABEL". */
  fromLabel: boolean;
}

/**
 * Builds the 3 questions for a scan: the category template, with slot 1 replaced by the Stage A
 * `missing_price_driver` when present (auto-selected only when Step 3 label/barcode text matches).
 */
/**
 * Gaming covers consoles and gear (wheels, headsets, controllers, VR). The Controllers question (§7.3)
 * only fits consoles, so non-console gaming items get a "What's included" question instead (ASSUMPTIONS.md).
 */
const CONSOLE_RE = /playstation|\bps[1-5]\b|\bps vita\b|xbox|nintendo|\bswitch\b|\bwii\b|game ?boy|steam deck|rog ally|legion go|\bconsole\b/i;
const CONSOLE_ACCESSORY_RE = /\b(controller|gamepad|dualsense|dualshock|joy-?con|headset|wheel|pedals?|stick|vr|camera|charging|dock|stand|case|skin)\b/i;

/** "G923 for PlayStation": what it works with, not what it is. */
const WORKS_WITH_RE = /\b(?:for|compatible|works with)\b.*/i;

export function isConsole(canonicalKey: string): boolean {
  // canonical_key = cat|brand|model|variant; a "PS5 controller" or "Xbox wheel" is gear, not a console.
  // A platform named only in the variant ("g923|playstation pc") is what the gear works with, so it never counts.
  const [, brand = '', model = '', variant = ''] = canonicalKey.toLowerCase().split('|');
  return CONSOLE_RE.test(`${brand} ${model.replace(WORKS_WITH_RE, '')}`) && !CONSOLE_ACCESSORY_RE.test(`${model} ${variant}`);
}

const GAMING_GEAR_INCLUDED = q('included', L("What's included", 'מה כלול'), [
  m('complete', 'Complete set', 'סט מלא', 1.0),
  m('missing', 'Missing parts / cables', 'חסרים חלקים / כבלים', 0.8),
  m('main', 'Main unit only', 'היחידה הראשית בלבד', 0.65),
]);

/**
 * Audio covers headphones and home audio (amps, speakers, turntables, receivers). The ear-pad / single-bud
 * questions only fit headphones, so other audio gear gets function / cosmetic / included (ASSUMPTIONS.md).
 */
const HEADPHONE_RE = /head ?phone|ear ?bud|earphone|airpods|\bbuds?\b|headset|in-ear|over-ear|on-ear|\biem\b|\bwh-|\bwf-|\bqc ?\d|quietcomfort|beats (solo|studio|fit|flex)|powerbeats/i;

export function isHeadphones(canonicalKey: string): boolean {
  const [, brand = '', model = '', variant = ''] = canonicalKey.toLowerCase().split('|');
  return HEADPHONE_RE.test(`${brand} ${model} ${variant}`);
}

const AUDIO_GEAR: [Question, Question, Question] = [
  q('function', L('Works fully?', 'עובד באופן מלא?'), WORKS('Hum / noise / minor issue', 'זמזום / רעש / תקלה קלה', 0.75, 0.3)),
  q('cosmetic', L('Cosmetic wear', 'מצב חיצוני'), [
    m('likenew', 'Like New', 'כמו חדש', 1.08),
    m('light', 'Light wear', 'בלאי קל', 1.0),
    m('heavy', 'Heavy wear', 'בלאי כבד', 0.85),
  ]),
  q('included', L("What's included", 'מה כלול'), [
    m('box', 'Box + remote / manual', 'קופסה + שלט / חוברת', 1.05),
    m('unit', 'Unit only', 'היחידה בלבד', 1.0),
    m('missing', 'Missing parts (tubes, cables)', 'חסרים חלקים (מנורות, כבלים)', 0.8),
  ]),
];

function templateFor(category: Category, canonicalKey: string | null): [Question, Question, Question] {
  if (category === 'audio' && canonicalKey && !isHeadphones(canonicalKey)) return AUDIO_GEAR;
  const [t1, t2, t3] = CATEGORY_TEMPLATES[category];
  if (category === 'gaming' && canonicalKey && !isConsole(canonicalKey)) {
    return [t1, q('condition', L('Condition', 'מצב'), WORKS('Minor issue', 'תקלה קלה', 0.8, 0.32)), GAMING_GEAR_INCLUDED];
  }
  return [t1, t2, t3];
}

export function buildQuestions(
  category: Category,
  driver: MissingPriceDriver | null,
  labelText: string | null,
  canonicalKey: string | null = null,
): QuestionSet {
  const [t1, t2, t3] = templateFor(category, canonicalKey);
  if (!driver) return { questions: [t1, t2, t3], preselected: [null, null, null], fromLabel: false };
  const q1 = driverToQuestion(driver);
  const auto = matchOcrHint(driver.ocr_pattern_hint, labelText, q1.options.map((o) => o.id));
  return { questions: [q1, t2, t3], preselected: [auto, null, null], fromLabel: auto !== null };
}

export class IncompleteAnswersError extends Error {
  readonly missing: number[];
  constructor(missing: number[]) {
    super(`unanswered question slots: ${missing.join(', ')}`);
    this.missing = missing;
    this.name = 'IncompleteAnswersError';
  }
}

/** Folds the 3 chosen answers into the engine's AnswerAdjustment. All 3 are required ("See Value" disabled until then). */
export function resolveAnswers(questions: readonly Question[], selected: readonly (string | null)[]): AnswerAdjustment {
  const out: AnswerAdjustment = { multiplier: 1, delta: { ILS: 0, USD: 0 }, labels: { en: [], he: [] }, partsOrEmptyBox: false };
  const missing: number[] = [];
  questions.forEach((question, i) => {
    const option = question.options.find((o) => o.id === selected[i]);
    if (!option) {
      missing.push(i + 1);
      return;
    }
    if (option.multiplier !== undefined) {
      if (question.kind === 'version') out.specMultiplier = (out.specMultiplier ?? 1) * option.multiplier;
      else out.multiplier *= option.multiplier;
    }
    if (option.delta) {
      out.delta.ILS += option.delta.ILS;
      out.delta.USD += option.delta.USD;
    }
    if (option.parts) out.partsOrEmptyBox = true;
    out.labels.en.push(option.label.en);
    out.labels.he.push(option.label.he);
  });
  if (missing.length) throw new IncompleteAnswersError(missing);
  return out;
}
