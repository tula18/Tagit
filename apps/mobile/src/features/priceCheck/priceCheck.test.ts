import { negotiationMessage } from '@tagit/shared/priceCheck';

import { liveVerdict, parseAsking } from './api';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({}) }));
jest.mock('@/lib/api', () => ({ callFunction: jest.fn() }));

const good = {
  status: 'ok' as const,
  currency: 'ILS' as const,
  quickSale: 1250,
  fairPrice: 1400,
  topDollar: 1600,
  demandScore: 80,
  confidence: 70,
  n: 6,
  proof: 'active' as const,
  flags: { emptyBox: false, bundle: false, forParts: false, limitedData: false, needsModelConfirmation: false, retailCapped: false },
};

describe('Price Check client', () => {
  it('parses the asking-price field', () => {
    expect(parseAsking('1,250')).toBe(1250);
    expect(parseAsking('₪ 999.5')).toBe(999.5);
    expect(parseAsking('')).toBeNull();
    expect(parseAsking('0')).toBeNull();
  });

  it('recomputes the verdict on device as the price is typed', () => {
    expect(liveVerdict(good, '')).toBeNull();
    expect(liveVerdict(undefined, '900')).toBeNull();
    expect(liveVerdict(good, '1,000')!.kind).toBe('steal');
    expect(liveVerdict(good, '1400')!.kind).toBe('fair');
    expect(liveVerdict(good, '1900')!.kind).toBe('overpriced');
    expect(liveVerdict({ ...good, status: 'insufficient_comps' }, '1400')).toBeNull();
  });

  it('builds the copyable message in Hebrew and English', () => {
    const v = liveVerdict(good, '1900')!;
    const he = negotiationMessage({ verdict: v, tiers: good, itemName: 'Apple iPhone 13', condition: 'good' }, 'he');
    const en = negotiationMessage({ verdict: v, tiers: good, itemName: 'Apple iPhone 13', condition: 'good' }, 'en');
    expect(he).toContain('היי, ראיתי את המודעה על Apple iPhone 13');
    expect(he).toContain(`₪${v.offer.toLocaleString('en-US')}`);
    expect(en).toContain('Would you consider');
    expect(en).toContain('₪1,250–₪1,600');
  });
});
