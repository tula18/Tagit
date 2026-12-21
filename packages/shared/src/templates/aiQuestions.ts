/**
 * AI-written questions (docs/AI_QUESTIONS.md, owner decision 2026-12-22 replacing the §7.3 fixed templates,
 * which stay as the fallback). The AI writes the words and picks an effect CODE; it never supplies a number.
 * What a code does to the price is fixed in `EFFECTS`. Any failed check drops the whole set → template questions.
 */
import type { Category } from '../pricing/types.ts';
import { type Question, type QuestionOption, type QuestionSet, matchOcrHint } from './questions.ts';

export const QUESTION_KINDS = ['version', 'function', 'cosmetic', 'included'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** Price effect per answer code. Every kind has exactly one ×1.0 code: the ordinary used item. */
export const EFFECTS = {
  version: { much_lower: 0.8, lower: 0.9, same: 1.0, higher: 1.1, much_higher: 1.25 },
  function: { works: 1.0, minor: 0.8, major: 0.55, parts: 0.32 },
  cosmetic: { new: 1.18, like_new: 1.08, normal: 1.0, worn: 0.85, heavy: 0.7 },
  included: { extras: 1.05, complete: 1.0, missing_small: 0.8, main_only: 0.65 },
} as const satisfies Record<QuestionKind, Record<string, number>>;

export const EFFECT_CODES: readonly string[] = QUESTION_KINDS.flatMap((k) => Object.keys(EFFECTS[k]));

/** As returned by the AI (compact keys: this is generated on every scan, so its length costs time). */
export interface AiQuestion {
  kind: QuestionKind;
  en: string;
  he: string;
  answers: { en: string; he: string; effect: string }[];
  /** `1:regex || 2:regex` (1-based answer number): label text that pre-selects a `version` answer. */
  label_hint: string | null;
}

export const AI_TEXT_MAX = 60;
const WORKING_CATEGORIES: ReadonlySet<Category> = new Set(['phones', 'computers', 'audio', 'gaming', 'appliances']);
const HEBREW = /[\u0590-\u05FF]/;
const PRICE_RE = /[₪$€£]|\b(?:nis|ils|usd|eur|shekels?|dollars?)\b|ש["״']ח|שקל|דולר/i;
const LINK_RE = /https?:|www\.|\w\.(?:com|net|org|io|il)\b|@/i;
/** An answer that says nothing must not move the price. */
const UNSURE_RE = /\b(?:not sure|unsure|don['’]?t know|unknown|untested)\b|לא בטוח|לא יודע|לא ידוע|לא נבדק/i;
const PERSONAL_RE =
  /e-?mail|password|passcode|\bimei\b|serial number|phone number|home address|credit card|\bid number|your (?:full )?name|מספר (?:ה)?טלפון|אימייל|דוא["״]ל|סיסמ|מספר סידורי|תעודת זהות|כרטיס אשראי|כתובת (?:ה)?(?:בית|מגורים)/i;
/** AI-supplied regexes run on the server against label text: only plain, non-repeating patterns are allowed. */
const SAFE_HINT_RE = /^[\w\s\\.\-|()[\]?:/]*(?:\{\d{1,2}(?:,\d{1,2})?\}[\w\s\\.\-|()[\]?:/]*)*$/;

function textIssue(text: string): string | null {
  const t = text.trim();
  if (!t) return 'empty_text';
  if (t.length > AI_TEXT_MAX) return 'too_long';
  if (PRICE_RE.test(t)) return 'price_in_text';
  if (LINK_RE.test(t)) return 'link_in_text';
  if (PERSONAL_RE.test(t)) return 'personal_details';
  return null;
}

/** First failed rule, or null when the set may be shown. */
export function aiQuestionsIssue(questions: readonly AiQuestion[] | null | undefined, category: Category): string | null {
  if (!questions) return 'missing';
  if (questions.length !== 3) return 'not_three_questions';
  const kinds = new Set(questions.map((x) => x.kind));
  if (kinds.size !== 3) return 'repeated_kind';
  if (!kinds.has('function') && (WORKING_CATEGORIES.has(category) || !kinds.has('cosmetic'))) return 'no_function_question';
  for (const x of questions) {
    const table: Record<string, number> = EFFECTS[x.kind];
    if (x.answers.length < 2 || x.answers.length > 4) return 'answer_count';
    const codes = x.answers.map((a) => a.effect);
    if (codes.some((c) => !Object.hasOwn(table, c))) return 'wrong_effect_for_kind';
    // Two versions may be worth the same; every other code is used once.
    const single = codes.filter((c) => !(x.kind === 'version' && c === 'same'));
    if (new Set(single).size !== single.length) return 'repeated_effect';
    if (!codes.some((c) => table[c] === 1)) return 'no_ordinary_answer';
    for (const lang of ['en', 'he'] as const) {
      const labels = x.answers.map((a) => a[lang].trim().toLowerCase());
      if (new Set(labels).size !== labels.length) return 'repeated_answer_text';
      for (const t of [x[lang], ...x.answers.map((a) => a[lang])]) {
        const issue = textIssue(t);
        if (issue) return issue;
      }
    }
    if (x.answers.some((a) => UNSURE_RE.test(a.en) || UNSURE_RE.test(a.he))) return 'unsure_answer';
    if (!HEBREW.test(x.he)) return 'title_not_hebrew';
    if ([x.en, ...x.answers.map((a) => a.en)].some((t) => HEBREW.test(t))) return 'hebrew_in_english';
  }
  return null;
}

function toQuestion(x: AiQuestion): Question {
  const table: Record<string, number> = EFFECTS[x.kind];
  let same = 0;
  return {
    id: x.kind,
    title: { en: x.en.trim(), he: x.he.trim() },
    source: 'ai_spec',
    kind: x.kind,
    options: x.answers.map((a): QuestionOption => ({
      id: a.effect === 'same' && ++same > 1 ? `same${same}` : a.effect,
      label: { en: a.en.trim(), he: a.he.trim() },
      multiplier: table[a.effect]!,
      ...(a.effect === 'parts' ? { parts: true } : {}),
    })),
  };
}

/** Rewrites the 1-based answer numbers of `label_hint` to option ids and matches the label text. */
function matchLabel(x: AiQuestion, q: Question, labelText: string | null): string | null {
  if (x.kind !== 'version' || !x.label_hint || x.label_hint.length > 300 || !labelText) return null;
  const entries = x.label_hint.split('||').flatMap((e) => {
    const m = /^\s*([1-4])\s*:(.+)$/s.exec(e);
    const id = m && q.options[Number(m[1]) - 1]?.id;
    return id && SAFE_HINT_RE.test(m[2]!) ? [`${id}:${m[2]!.trim()}`] : [];
  });
  return matchOcrHint(
    entries.join('||'),
    labelText,
    q.options.map((o) => o.id),
  );
}

/** The checked set in display order (version first, so "● FROM LABEL" is on the first question), or null. */
export function buildAiQuestions(questions: readonly AiQuestion[] | null | undefined, category: Category, labelText: string | null): QuestionSet | null {
  if (!questions || aiQuestionsIssue(questions, category)) return null;
  const sorted = [...questions].sort((a, b) => QUESTION_KINDS.indexOf(a.kind) - QUESTION_KINDS.indexOf(b.kind));
  const built = sorted.map(toQuestion) as QuestionSet['questions'];
  const auto = matchLabel(sorted[0]!, built[0], labelText);
  return { questions: built, preselected: [auto, null, null], fromLabel: auto !== null };
}

const flatKey = (k: string) => k.split('|').slice(1).join(' ').replace(/\s+/g, ' ').trim();
/** Same brand/model/variant words, wherever the "|" separators fall ("ps5 slim|1tb" = "ps5 slim 1tb|"). */
export const sameIdentity = (a: string, b: string): boolean => flatKey(a) === flatKey(b);

/**
 * The item was renamed after the questions were written ("Not right?" or a Lens fix): the version answer was
 * about another model, so it no longer moves the price. The answers about this unit's state still count.
 */
export const withoutVersionEffect = (questions: readonly Question[]): Question[] =>
  questions.map((x) => (x.kind === 'version' ? { ...x, options: x.options.map((o) => ({ ...o, multiplier: 1 })) } : x));
