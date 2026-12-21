import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeValuation } from '../pricing/computeValuation.ts';
import { input, stageA } from '../pricing/fixtures.test-helpers.ts';
import { type AiQuestion, EFFECTS, QUESTION_KINDS, aiQuestionsIssue, buildAiQuestions, sameIdentity, withoutVersionEffect } from './aiQuestions.ts';
import { resolveAnswers } from './questions.ts';

const VERSION: AiQuestion = {
  kind: 'version',
  en: 'Which edition?',
  he: 'איזו גרסה?',
  answers: [
    { en: 'Digital', he: 'דיגיטלית', effect: 'same' },
    { en: 'Disc drive', he: 'עם כונן דיסקים', effect: 'higher' },
  ],
  label_hint: '2:CFI-20\\d{2}A || 1:CFI-20\\d{2}B',
};
const FUNCTION: AiQuestion = {
  kind: 'function',
  en: 'Does it work?',
  he: 'האם זה עובד?',
  answers: [
    { en: 'Works great', he: 'עובד מצוין', effect: 'works' },
    { en: 'Noisy fan', he: 'מאוורר רועש', effect: 'minor' },
    { en: 'For parts', he: 'לחלקים', effect: 'parts' },
  ],
  label_hint: null,
};
const INCLUDED: AiQuestion = {
  kind: 'included',
  en: "What's included?",
  he: 'מה כלול?',
  answers: [
    { en: 'Everything', he: 'הכל', effect: 'complete' },
    { en: 'No controller', he: 'בלי שלט', effect: 'missing_small' },
  ],
  label_hint: null,
};
const COSMETIC: AiQuestion = {
  kind: 'cosmetic',
  en: 'How does it look?',
  he: 'איך זה נראה?',
  answers: [
    { en: 'Like new', he: 'כמו חדש', effect: 'like_new' },
    { en: 'Normal wear', he: 'בלאי רגיל', effect: 'normal' },
  ],
  label_hint: null,
};
const SET = [FUNCTION, INCLUDED, VERSION];
const withAnswers = (x: AiQuestion, answers: AiQuestion['answers']): AiQuestion => ({ ...x, answers });
const retitled = (x: AiQuestion, en: string, he = x.he): AiQuestion => ({ ...x, en, he });

describe('AI questions: checks', () => {
  it('accepts a good set', () => {
    assert.equal(aiQuestionsIssue(SET, 'gaming'), null);
    assert.equal(aiQuestionsIssue([VERSION, COSMETIC, INCLUDED], 'furniture'), null, 'nothing to work: cosmetic is enough');
  });

  it('names the first failed rule', () => {
    const [works, minor, parts] = FUNCTION.answers as [AiQuestion['answers'][0], AiQuestion['answers'][0], AiQuestion['answers'][0]];
    const same = { en: 'White', he: 'לבן', effect: 'same' };
    const cases: [string, AiQuestion[] | null, ('gaming' | 'furniture')?][] = [
      ['missing', null],
      ['not_three_questions', [FUNCTION, INCLUDED]],
      ['repeated_kind', [FUNCTION, INCLUDED, INCLUDED]],
      ['no_function_question', [VERSION, COSMETIC, INCLUDED]],
      ['answer_count', [withAnswers(FUNCTION, [works]), INCLUDED, VERSION]],
      ['wrong_effect_for_kind', [withAnswers(FUNCTION, [works, { ...minor, effect: 'heavy' }]), INCLUDED, VERSION]],
      ['wrong_effect_for_kind', [withAnswers(FUNCTION, [works, { ...minor, effect: 'constructor' }]), INCLUDED, VERSION]],
      ['repeated_effect', [withAnswers(FUNCTION, [works, minor, { ...parts, effect: 'minor' }]), INCLUDED, VERSION]],
      ['no_ordinary_answer', [withAnswers(FUNCTION, [minor, parts]), INCLUDED, VERSION]],
      ['repeated_answer_text', [withAnswers(FUNCTION, [works, { ...minor, en: 'works great ' }]), INCLUDED, VERSION]],
      ['empty_text', [retitled(FUNCTION, ' '), INCLUDED, VERSION]],
      ['too_long', [retitled(FUNCTION, 'x'.repeat(61)), INCLUDED, VERSION]],
      ['price_in_text', [retitled(FUNCTION, 'Worth ₪500?'), INCLUDED, VERSION]],
      ['price_in_text', [retitled(FUNCTION, 'Works?', 'שווה 500 שקל?'), INCLUDED, VERSION]],
      ['link_in_text', [retitled(FUNCTION, 'See deals.com'), INCLUDED, VERSION]],
      ['personal_details', [retitled(FUNCTION, 'What is your email?'), INCLUDED, VERSION]],
      ['personal_details', [retitled(FUNCTION, 'Works?', 'מה מספר הטלפון שלך?'), INCLUDED, VERSION]],
      ['unsure_answer', [withAnswers(FUNCTION, [works, { ...minor, en: 'Not sure' }]), INCLUDED, VERSION]],
      ['title_not_hebrew', [retitled(FUNCTION, 'Works?', 'Works?'), INCLUDED, VERSION]],
      ['hebrew_in_english', [retitled(FUNCTION, 'עובד?'), INCLUDED, VERSION]],
    ];
    for (const [want, set, category] of cases) assert.equal(aiQuestionsIssue(set, category ?? 'gaming'), want);
    assert.equal(
      aiQuestionsIssue(
        [VERSION, FUNCTION, INCLUDED].map((x) => (x.kind === 'version' ? withAnswers(x, [same, { ...same, en: 'Black', he: 'שחור' }]) : x)),
        'gaming',
      ),
      null,
      '`same` may repeat',
    );
  });

  it('does not reject ordinary wording', () => {
    for (const [en, he] of [
      ['Does the phone work?', 'האם הטלפון עובד?'],
      ['Battery 85%+', 'סוללה 85%+'],
      ['USB-C case?', 'קייס USB-C?'],
    ] as const) {
      assert.equal(aiQuestionsIssue([retitled(FUNCTION, en, he), INCLUDED, VERSION], 'gaming'), null, en);
    }
  });

  it('every kind has exactly one ordinary (×1.0) answer', () => {
    for (const k of QUESTION_KINDS) assert.equal(Object.values(EFFECTS[k]).filter((v) => v === 1).length, 1, k);
  });
});

describe('AI questions: built set', () => {
  it('puts version first, prices from the table, never carries an amount', () => {
    const qs = buildAiQuestions(SET, 'gaming', null)!;
    assert.deepEqual(
      qs.questions.map((q) => q.id),
      ['version', 'function', 'included'],
    );
    assert.deepEqual(qs.preselected, [null, null, null]);
    assert.ok(qs.questions.every((q) => q.source === 'ai_spec' && q.options.every((o) => o.delta === undefined)));
    assert.equal(buildAiQuestions(null, 'gaming', null), null);
    assert.equal(buildAiQuestions([FUNCTION], 'gaming', null), null);
  });

  it('pre-selects the version from the label; unsafe or wrong hints are ignored', () => {
    const at = (label_hint: string | null, text: string | null) => buildAiQuestions([FUNCTION, INCLUDED, { ...VERSION, label_hint }], 'gaming', text)!;
    const hit = at(VERSION.label_hint, 'MODEL CFI-2016A 1TB');
    assert.deepEqual([hit.preselected[0], hit.fromLabel], ['higher', true]);
    assert.equal(at(VERSION.label_hint, 'MODEL CFI-2016B').preselected[0], 'same');
    assert.equal(at(VERSION.label_hint, null).fromLabel, false);
    assert.equal(at('2:(C+)+$', 'CCCC').fromLabel, false, 'repeating patterns could hang the server');
    assert.equal(at('2:.*', 'anything').fromLabel, false);
    assert.equal(at('4:CFI', 'CFI').fromLabel, false, 'no such answer');
    assert.equal(at(`2:${'A'.repeat(301)}`, 'A'.repeat(400)).fromLabel, false);
    const noVersion = buildAiQuestions([FUNCTION, INCLUDED, { ...COSMETIC, label_hint: '1:CFI' }], 'gaming', 'CFI')!;
    assert.equal(noVersion.fromLabel, false, 'condition is never read from a label');
  });

  it('equal versions get separate ids', () => {
    const two = withAnswers(VERSION, [
      { en: 'White', he: 'לבן', effect: 'same' },
      { en: 'Black', he: 'שחור', effect: 'same' },
    ]);
    assert.deepEqual(
      buildAiQuestions([two, FUNCTION, INCLUDED], 'gaming', null)!.questions[0].options.map((o) => o.id),
      ['same', 'same2'],
    );
  });

  it('a version answer moves the price but not the condition or its ceiling', () => {
    const qs = buildAiQuestions(SET, 'gaming', null)!;
    const adj = resolveAnswers(qs.questions, ['higher', 'works', 'complete']);
    assert.deepEqual([adj.multiplier, adj.specMultiplier, adj.partsOrEmptyBox], [1, 1.1, false]);
    assert.equal(resolveAnswers(qs.questions, ['same', 'parts', 'complete']).partsOrEmptyBox, true);
    const price = (version: string, parts = false) =>
      computeValuation(
        input({
          answers: resolveAnswers(qs.questions, [version, 'works', 'complete']),
          stageA: stageA({ max_visual_condition: 'good', is_for_parts_only: parts }),
        }),
      );
    const [base, up] = [price('same'), price('higher')];
    assert.ok(Math.abs(up.fairPrice / base.fairPrice - 1.1) < 0.03, `${base.fairPrice} → ${up.fairPrice}`);
    assert.equal(up.effectiveCondition, base.effectiveCondition);
    assert.equal(price('same', true).fairPrice, price('higher', true).fairPrice, 'for-parts price is fixed');
  });

  it('a renamed item keeps the state answers and drops the version effect', () => {
    const qs = buildAiQuestions(SET, 'gaming', null)!;
    const adj = resolveAnswers(withoutVersionEffect(qs.questions), ['higher', 'minor', 'complete']);
    assert.deepEqual([adj.multiplier, adj.specMultiplier], [0.8, 1]);
    assert.ok(sameIdentity('gaming|sony|ps5 slim|1tb', 'gaming|sony|ps5 slim 1tb|'));
    assert.ok(!sameIdentity('gaming|sony|ps5 slim|1tb', 'gaming|sony|ps5 pro|'));
  });
});
