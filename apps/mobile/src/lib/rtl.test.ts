import { LRI, PDI, isolateAuto, formatAmount, formatMoney, formatMoneyDelta, formatMoneyRange, inputAlign, mirrorIfRTL, trackedLetterSpacing } from './rtl';

describe('formatMoney BiDi isolation', () => {
  it('wraps ILS in LRI/PDI with the symbol first (Hebrew & English identical)', () => {
    expect(formatMoney(1830, 'ILS')).toBe('\u2066₪1,830\u2069');
  });
  it('formats USD', () => expect(formatMoney(495, 'USD')).toBe(`${LRI}$495${PDI}`));
  it('keeps agorot/cents only when non-integer', () => {
    expect(formatMoney(9.9, 'ILS')).toBe(`${LRI}₪9.90${PDI}`);
    expect(formatMoney(179.9, 'ILS')).toBe(`${LRI}₪179.90${PDI}`);
    expect(formatMoney(2.99, 'USD')).toBe(`${LRI}$2.99${PDI}`);
  });
  it('groups thousands', () => expect(formatAmount(1234567)).toBe('1,234,567'));
  it('rounds to decimals mode', () => {
    expect(formatAmount(10.004)).toBe('10');
    expect(formatAmount(10.5, { decimals: 0 })).toBe('11');
  });
  it('uses a real minus sign for negatives', () => expect(formatMoney(-40, 'USD')).toBe(`${LRI}\u2212$40${PDI}`));
  it('rejects non-finite input', () => expect(() => formatMoney(Number.NaN, 'ILS')).toThrow(RangeError));
});

describe('ranges & deltas', () => {
  it('isolates the whole range once', () => {
    expect(formatMoneyRange(1150, 1400, 'ILS')).toBe('\u2066₪1,150–₪1,400\u2069');
  });
  it('signs deltas', () => {
    expect(formatMoneyDelta(180, 'ILS')).toBe(`${LRI}+₪180${PDI}`);
    expect(formatMoneyDelta(-40, 'USD')).toBe(`${LRI}\u2212$40${PDI}`);
    expect(formatMoneyDelta(0, 'USD')).toBe(`${LRI}$0${PDI}`);
  });
});

describe('direction helpers', () => {
  it('mirrors only in RTL', () => {
    expect(mirrorIfRTL(true)).toEqual({ transform: [{ scaleX: -1 }] });
    expect(mirrorIfRTL(false)).toEqual({ transform: [{ scaleX: 1 }] });
  });
  it('aligns inputs by direction', () => {
    expect(inputAlign(true)).toEqual({ textAlign: 'right' });
    expect(inputAlign(false)).toEqual({ textAlign: 'left' });
  });
  it('never tracks letters in Hebrew', () => {
    expect(trackedLetterSpacing(true, 1)).toBe(0);
    expect(trackedLetterSpacing(false, 1)).toBe(1);
  });
});

describe('formatMoney inside Hebrew and English copy (BiDi)', () => {
  const he = (price: string) => `מחיר הוגן: ${price} · מכירה מהירה`;
  const en = (price: string) => `Fair price: ${price} · quick sale`;
  it.each([
    ['ILS', 1830, '₪1,830'],
    ['USD', 495, '$495'],
  ] as const)('%s stays one isolated LTR run in both locales', (cur, amount, visible) => {
    for (const sentence of [he(formatMoney(amount, cur)), en(formatMoney(amount, cur))]) {
      expect(sentence.split(LRI)).toHaveLength(2);
      expect(sentence.split(PDI)).toHaveLength(2);
      expect(sentence).toContain(`${LRI}${visible}${PDI}`);
    }
  });
  it('ranges and deltas isolate each amount independently in Hebrew', () => {
    const s = he(formatMoneyRange(1200, 1650, 'ILS'));
    expect(s.split(LRI).length - 1).toBe(s.split(PDI).length - 1);
    expect(formatMoneyDelta(-150, 'ILS')).toContain('\u2212');
  });
});

it('isolateAuto wraps user text in FSI…PDI', () => expect(isolateAuto('שלום')).toBe('\u2068שלום\u2069'));
