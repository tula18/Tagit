import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CATEGORIES } from '../pricing/types.ts';
import { formatIcu } from './icu.ts';
import { clampTitle, generateListingCopy, itemName, type ListingCopyInput } from './listingCopy.ts';
import {
  CATEGORY_TEMPLATES,
  IncompleteAnswersError,
  type MissingPriceDriver,
  buildQuestions,
  driverToQuestion,
  isConsole,
  isHeadphones,
  matchOcrHint,
  resolveAnswers,
} from './questions.ts';
import { YAD2_BANNED, containsYad2Banned, scrubYad2 } from './yad2Scrub.ts';

const PS5_DRIVER: MissingPriceDriver = {
  id: 'edition',
  label_en: 'Edition',
  label_he: 'מהדורה',
  ocr_pattern_hint: 'disc:CFI-20\\d{2}A || digital:CFI-20\\d{2}B',
  options: [
    { value: 'disc', label_en: 'Disc Edition', label_he: 'מהדורת דיסק', delta_ils: 180, delta_usd: 50, multiplier: 1 },
    { value: 'digital', label_en: 'Digital Edition', label_he: 'מהדורה דיגיטלית', delta_ils: 0, delta_usd: 0, multiplier: 1 },
  ],
};

describe('category templates (§7.3)', () => {
  it('cover all 9 categories (8 templates; phones & computers share) with exactly 3 questions of bilingual options', () => {
    assert.deepEqual(Object.keys(CATEGORY_TEMPLATES).sort(), [...CATEGORIES].sort());
    assert.equal(CATEGORY_TEMPLATES.phones, CATEGORY_TEMPLATES.computers);
    for (const [cat, qs] of Object.entries(CATEGORY_TEMPLATES)) {
      assert.equal(qs.length, 3, cat);
      for (const q of qs) {
        assert.ok(q.title.en && q.title.he, `${cat}.${q.id}`);
        assert.ok(q.options.length >= 2);
        for (const o of q.options) {
          assert.ok(o.label.en && /[\u0590-\u05FF]|^[A-Za-z0-9 ().-]+$/.test(o.label.he), `${cat}.${q.id}.${o.id}`);
          assert.ok(o.multiplier !== undefined || o.delta !== undefined || o.id === 'one', `${cat}.${q.id}.${o.id} has an effect`);
        }
      }
    }
  });

  it('carries the spec multipliers / deltas verbatim', () => {
    const opt = (cat: keyof typeof CATEGORY_TEMPLATES, qi: number, id: string) => CATEGORY_TEMPLATES[cat][qi]!.options.find((o) => o.id === id)!;
    assert.equal(opt('gaming', 1, 'minor').multiplier, 0.8);
    assert.deepEqual(opt('gaming', 2, 'two').delta, { ILS: 160, USD: 45 });
    assert.deepEqual(opt('gaming', 2, 'none').delta, { ILS: -140, USD: -40 });
    assert.equal(opt('audio', 2, 'single').multiplier, 0.48);
    assert.equal(opt('sneakers_fashion', 0, 'deadstock').multiplier, 1.18);
    assert.equal(opt('bikes_sports', 0, 'repair').multiplier, 0.45);
    assert.equal(opt('phones', 1, 'parts').multiplier, 0.32);
    assert.equal(opt('appliances', 0, 'parts').multiplier, 0.3);
    assert.equal(opt('furniture', 2, 'free').multiplier, 1.03);
    assert.equal(opt('general', 1, 'fair').multiplier, 0.78);
  });

  it('uses the prototype copy for demo options', () => {
    const o = CATEGORY_TEMPLATES.gaming[1].options.find((x) => x.id === 'minor')!;
    assert.deepEqual(o.label, { en: 'Noisy fan / minor issue', he: 'מאוורר רועש / תקלה קלה' });
  });
});

describe('AI spec slot + label auto-detect', () => {
  it('replaces slot 1 and pre-selects from the label (● FROM LABEL)', () => {
    const set = buildQuestions('gaming', PS5_DRIVER, 'MODEL CFI-2016A SONY');
    assert.equal(set.questions[0].source, 'ai_spec');
    assert.deepEqual(set.preselected, ['disc', null, null]);
    assert.equal(set.fromLabel, true);
    assert.equal(buildQuestions('gaming', PS5_DRIVER, 'CFI-2016B').preselected[0], 'digital');
  });

  it('no label / no match / no driver → nothing pre-selected', () => {
    assert.equal(buildQuestions('gaming', PS5_DRIVER, null).fromLabel, false);
    assert.equal(buildQuestions('gaming', PS5_DRIVER, 'random text').preselected[0], null);
    const plain = buildQuestions('audio', null, 'whatever');
    assert.equal(plain.questions[0].id, 'sound_battery');
    assert.equal(plain.fromLabel, false);
  });

  it('matchOcrHint ignores malformed regex, unknown values and bad entries', () => {
    assert.equal(matchOcrHint('disc:([ || digital:B$', 'xB', ['disc', 'digital']), 'digital');
    assert.equal(matchOcrHint('ghost:.* || :x || nocolon', 'abc', ['disc']), null);
    assert.equal(matchOcrHint(null, 'abc', ['disc']), null);
  });

  it('driverToQuestion maps deltas and non-unit multipliers', () => {
    const q = driverToQuestion({
      ...PS5_DRIVER,
      options: [{ value: 'tb2', label_en: '2TB', label_he: '2TB', delta_ils: 0, delta_usd: 0, multiplier: 1.12 }],
    });
    assert.deepEqual(q.options[0], { id: 'tb2', label: { en: '2TB', he: '2TB' }, multiplier: 1.12 });
    assert.deepEqual(driverToQuestion(PS5_DRIVER).options[0]!.delta, { ILS: 180, USD: 50 });
  });
});

describe('resolveAnswers', () => {
  it('folds multipliers, deltas, labels and the parts flag', () => {
    const { questions } = buildQuestions('gaming', PS5_DRIVER, null);
    const r = resolveAnswers(questions, ['disc', 'great', 'two']);
    assert.equal(r.multiplier, 1);
    assert.deepEqual(r.delta, { ILS: 340, USD: 95 });
    assert.deepEqual(r.labels.en, ['Disc Edition', 'Works great', '2 Controllers']);
    assert.equal(r.partsOrEmptyBox, false);
    const parts = resolveAnswers(CATEGORY_TEMPLATES.audio, ['parts', 'light', 'single']);
    assert.ok(Math.abs(parts.multiplier - 0.3 * 0.48) < 1e-12);
    assert.equal(parts.partsOrEmptyBox, true);
  });

  it('requires all three answers', () => {
    assert.throws(() => resolveAnswers(CATEGORY_TEMPLATES.general, ['great', null, 'bogus']), (e: unknown) => {
      assert.ok(e instanceof IncompleteAnswersError);
      assert.deepEqual(e.missing, [2, 3]);
      return true;
    });
  });
});

describe('ICU subset', () => {
  it('arguments, select, plural with # and =n, nesting', () => {
    assert.equal(formatIcu('Hi {name}!', { name: 'Dana' }, 'en'), 'Hi Dana!');
    assert.equal(formatIcu('{x}', { x: null }, 'en'), '');
    assert.equal(formatIcu('{c, select, a {A} other {O}}', { c: 'a' }, 'en'), 'A');
    assert.equal(formatIcu('{c, select, a {A} other {O-{n}}}', { c: 'z', n: 2 }, 'en'), 'O-2');
    assert.equal(formatIcu('{c, select, a {A}}', { c: 'z' }, 'en'), '');
    assert.equal(formatIcu('{n, plural, =0 {none} one {# photo} other {# photos}}', { n: 0 }, 'en'), 'none');
    assert.equal(formatIcu('{n, plural, one {# photo} other {# photos}}', { n: 1 }, 'en'), '1 photo');
    assert.equal(formatIcu('{n, plural, one {תמונה אחת} other {# תמונות}}', { n: 3 }, 'he'), '3 תמונות');
    assert.equal(formatIcu('{n, plural, few {x}}', { n: 3 }, 'en'), '');
    assert.equal(formatIcu('{n, plural, one {a} other {b}}', {}, 'en'), 'b');
  });

  it('rejects malformed patterns', () => {
    assert.throws(() => formatIcu('{oops', {}, 'en'), SyntaxError);
    assert.throws(() => formatIcu('{n, selectordinal, one {#st} other {#th}}', { n: 1 }, 'en'), /unsupported argument type "selectordinal"/);
  });
});

describe('Yad2 scrubber', () => {
  it('removes URLs, domains, wa.me and phone numbers (spec regex + spaced phones)', () => {
    const dirty =
      'אוזניות במצב מצוין https://x.co/abc www.shop.co.il deal.com wa.me/972501234567 התקשרו 054-1234567 או 0541234567 או 054 123 4567 או +972 54-123-4567\nאפשר לפנות בוואטסאפ';
    const clean = scrubYad2(dirty);
    assert.equal(containsYad2Banned(clean), false);
    assert.doesNotMatch(clean, /\d{3}[\s-]?\d{4}/);
    assert.match(clean, /אפשר לפנות בוואטסאפ/);
    assert.match(clean, /^אוזניות במצב מצוין/);
  });

  it('keeps clean text intact and collapses blank lines', () => {
    assert.equal(scrubYad2('שלום\n\n\n\nעולם'), 'שלום\n\nעולם');
    assert.equal(scrubYad2('Sony WH-1000XM5 1000 ₪'), 'Sony WH-1000XM5 1000 ₪');
    assert.equal(YAD2_BANNED.flags.includes('g'), true);
  });
});

describe('listing copy', () => {
  const base: ListingCopyInput = {
    brand: 'Sony',
    model: 'PlayStation 5 Slim',
    variant: '1TB',
    fallbackName: { en: 'Game console', he: 'קונסולת משחק' },
    condition: 'good',
    answers: { en: ['Disc Edition', 'Works great', '2 Controllers'], he: ['מהדורת דיסק', 'עובד מצוין', '2 שלטים'] },
    region: 'IL',
    isBundle: false,
    photoCount: 3,
  };

  it('generates all six fields with the modular answers, deterministically', () => {
    const c = generateListingCopy(base);
    assert.deepEqual(c, generateListingCopy(base));
    assert.equal(c.yad2_title_he, 'Sony PlayStation 5 Slim 1TB – במצב טוב');
    assert.match(c.yad2_desc_he, /מהדורת דיסק · עובד מצוין · 2 שלטים/);
    assert.match(c.yad2_desc_he, /3 תמונות מצורפות/);
    assert.match(c.yad2_desc_he, /אפשר לפנות בוואטסאפ/);
    assert.equal(containsYad2Banned(c.yad2_desc_he), false);
    assert.match(c.fb_desc, /תשלום רק במסירה/);
    assert.equal(c.ebay_title_en, 'Sony PlayStation 5 Slim 1TB - Good condition');
    assert.match(c.ebay_desc_en, /Details: Disc Edition · Works great · 2 Controllers\./);
    assert.match(c.ebay_desc_en, /3 actual photos/);
  });

  it('bundle / single photo / US / unbranded / every condition', () => {
    const us = generateListingCopy({ ...base, region: 'US', isBundle: true, photoCount: 1, brand: null, model: null, variant: null, condition: 'poor' });
    assert.equal(us.fb_title, 'Game console - For parts / not working');
    assert.match(us.fb_desc, /Sold as a bundle\./);
    assert.match(us.ebay_desc_en, /1 actual photo of/);
    assert.match(us.ebay_desc_en, /Sold as a bundle; all pictured items included\./);
    const ilBundle = generateListingCopy({ ...base, isBundle: true, photoCount: 1, condition: 'like_new' });
    assert.match(ilBundle.yad2_desc_he, /נמכר כחבילה/);
    assert.match(ilBundle.yad2_desc_he, /תמונה אחת מצורפת/);
    assert.match(ilBundle.fb_desc, /נמכר כחבילה\./);
    assert.match(generateListingCopy({ ...base, condition: 'fair' }).ebay_title_en, /Fair condition/);
    assert.equal(itemName({ ...base, brand: null, model: null, variant: null }, 'he'), 'קונסולת משחק');
  });

  it('clampTitle trims to the limit on a word boundary', () => {
    const long = 'Sony PlayStation 5 Slim 1TB Disc Edition with two DualSense controllers and every original accessory';
    const t = clampTitle(long);
    assert.ok(t.length <= 80);
    assert.ok(long.startsWith(t));
    assert.equal(clampTitle('x'.repeat(90)).length, 80);
    assert.equal(clampTitle('short'), 'short');
  });
});

describe('gaming: consoles vs gear', () => {
  it('consoles keep the Controllers question; wheels / headsets / controllers get "What\'s included"', () => {
    assert.equal(isConsole('gaming|sony|playstation 5 slim|disc'), true);
    assert.equal(isConsole('gaming|nintendo|switch oled|'), true);
    assert.equal(isConsole('gaming|microsoft|xbox series x|'), true);
    assert.equal(isConsole('gaming|logitech|g923|racing wheel and pedals for playstation and pc trueforce'), false);
    assert.equal(isConsole('gaming|sony|dualsense controller|white'), false);
    assert.equal(isConsole('gaming|steelseries|arctis nova 7|'), false);
    assert.equal(isConsole('gaming||playstation 5|'), true);
    assert.equal(isConsole('gaming|valve|steam deck|512gb'), true);
    assert.equal(isConsole('gaming|asus|rog ally|z1 extreme'), true);
    // Names the AI really returned for one Logitech G923 wheel (staging, 2026-12-21).
    for (const k of ['g923|', 'g923|playstation pc', 'g923|playstation pc trueforce', 'g923 trueforce|playstation pc', 'g923 for playstation|', 'g923 racing wheel|xbox', 'g29 driving force|playstation']) {
      assert.equal(isConsole(`gaming|logitech|${k}`), false, k);
    }
    const wheel = buildQuestions('gaming', null, null, 'gaming|logitech|g923|racing wheel and pedals for playstation and pc trueforce');
    assert.deepEqual(wheel.questions.map((q) => q.id), ['cosmetic', 'condition', 'included']);
    assert.ok(!JSON.stringify(wheel.questions).includes('Controller'));
    const ps5 = buildQuestions('gaming', null, null, 'gaming|sony|playstation 5 slim|disc');
    assert.equal(ps5.questions[2].id, 'controllers');
    assert.equal(buildQuestions('gaming', null, null).questions[2].id, 'controllers');
  });
});

describe('audio: headphones vs home audio', () => {
  it('amps / speakers get function, cosmetic, included; headphones keep ear-pad questions', () => {
    assert.equal(isHeadphones('audio|apple|airpods pro|2nd generation'), true);
    assert.equal(isHeadphones('audio|sony|wh-1000xm5|'), true);
    assert.equal(isHeadphones('audio|jolida|jd 102b|tube amplifier'), false);
    assert.equal(isHeadphones('audio|jbl|flip 6|'), false);
    const amp = buildQuestions('audio', null, null, 'audio|jolida|jd 102b|tube amplifier');
    assert.deepEqual(amp.questions.map((q) => q.id), ['function', 'cosmetic', 'included']);
    assert.ok(!JSON.stringify(amp.questions).includes('Ear pads'));
    assert.equal(buildQuestions('audio', null, null, 'audio|sony|wh-1000xm5|').questions[1].id, 'pads_body');
  });
});
