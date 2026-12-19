import {
  afterShot,
  allAnswered,
  canGetPrice,
  deltaLabel,
  dhashHex,
  errorKey,
  formatMoney,
  initialCapture,
  remove,
  retake,
  shotCount,
  skip,
} from './scanLogic';

describe('capture step machine', () => {
  it('walks front → detail → label and finishes', () => {
    let s = initialCapture();
    expect(s.current).toBe('front');
    expect(canGetPrice(s)).toBe(false);
    s = afterShot(s);
    expect(s.current).toBe('detail');
    expect(canGetPrice(s)).toBe(true);
    s = afterShot(afterShot(s));
    expect(s.current).toBeNull();
    expect(shotCount(s)).toBe(3);
  });

  it('never skips the front photo; skips optional steps', () => {
    let s = skip(initialCapture());
    expect(s.current).toBe('front');
    s = skip(afterShot(s));
    expect(s.slots.detail).toBe('skipped');
    expect(s.current).toBe('label');
    s = skip(s);
    expect(s.current).toBeNull();
    expect(shotCount(s)).toBe(1);
  });

  it('retake targets a slot; remove reopens the first empty one', () => {
    let s = afterShot(afterShot(initialCapture()));
    s = retake(s, 'front');
    expect(s.current).toBe('front');
    s = afterShot(s);
    expect(s.current).toBe('label');
    s = remove(s, 'front');
    expect(s.current).toBe('front');
    expect(canGetPrice(s)).toBe(false);
  });
});

describe('helpers', () => {
  it('converts signed decimal dHash to 16-hex', () => {
    expect(dhashHex('0')).toBe('0000000000000000');
    expect(dhashHex('-1')).toBe('ffffffffffffffff');
    expect(dhashHex('255')).toBe('00000000000000ff');
  });

  it('checks answer completeness', () => {
    expect(allAnswered(['a', 'b', null])).toBe(false);
    expect(allAnswered(['a', 'b', 'c'])).toBe(true);
  });

  it('formats money and deltas', () => {
    expect(formatMoney(1240.4, 'ILS')).toBe('₪1,240');
    expect(formatMoney(366, 'USD')).toBe('$366');
    expect(deltaLabel({ ILS: 180, USD: 50 }, 'ILS')).toBe('+₪180');
    expect(deltaLabel({ ILS: -90, USD: -25 }, 'USD')).toBe('−$25');
    expect(deltaLabel({ ILS: 0, USD: 0 }, 'ILS')).toBeNull();
    expect(deltaLabel(undefined, 'ILS')).toBeNull();
  });

  it('maps API errors to copy keys', () => {
    expect(errorKey({ code: 'QUOTA_EXHAUSTED', status: 402 })).toBe('errors.quotaExhausted');
    expect(errorKey({ status: 429 })).toBe('errors.rateLimited');
    expect(errorKey({ code: 'STAGE_A_FAILED', status: 502 })).toBe('errors.stageAFailure');
    expect(errorKey({ status: 401 })).toBe('errors.sessionExpired');
    expect(errorKey(new TypeError('Network request failed'))).toBe('errors.network');
    expect(errorKey(new Error('x'))).toBe('errors.generic');
  });
});
