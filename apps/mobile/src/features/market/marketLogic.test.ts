import { barPosition, conversationScamPatterns, daysLeft, displayIL, fairLabel, initial, marketErrorKey, monthlyDelta, pctVsFair, timeAgo, toE164IL, topItems, vaultCurrency, vaultTotal, waLink } from './marketLogic';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('marketLogic', () => {
  it('timeAgo buckets', () => {
    expect(timeAgo(ago(10_000), NOW)).toEqual({ key: 'market.agoNow', count: 0 });
    expect(timeAgo(ago(5 * 60_000), NOW)).toEqual({ key: 'market.agoMin', count: 5 });
    expect(timeAgo(ago(3 * 3_600_000), NOW)).toEqual({ key: 'market.agoHour', count: 3 });
    expect(timeAgo(ago(2 * 86_400_000), NOW)).toEqual({ key: 'market.agoDay', count: 2 });
    expect(timeAgo(new Date(NOW + 60_000).toISOString(), NOW).key).toBe('market.agoNow');
  });

  it('fair value percent + label', () => {
    expect(pctVsFair(900, 1000)).toBe(10);
    expect(pctVsFair(1100, 1000)).toBe(-10);
    expect(pctVsFair(100, 0)).toBe(0);
    expect(fairLabel(10)).toEqual({ key: 'listing.belowMarket', pct: 10 });
    expect(fairLabel(-12)).toEqual({ key: 'listing.aboveMarket', pct: 12 });
    expect(fairLabel(1)).toEqual({ key: 'listing.atFair', pct: 0 });
  });

  it('bar position is clamped and centred on the median', () => {
    expect(barPosition(1000, 1000)).toBe(50);
    expect(barPosition(100, 1000)).toBe(4);
    expect(barPosition(5000, 1000)).toBe(96);
    expect(barPosition(5, 0)).toBe(50);
  });

  it('wa.me link strips the plus and encodes the prefill', () => {
    expect(waLink('+972501234567', 'היי, זה עדיין זמין?')).toBe(`https://wa.me/972501234567?text=${encodeURIComponent('היי, זה עדיין זמין?')}`);
  });

  it('conversation scam chips are deduped and ordered', () => {
    expect(conversationScamPatterns(['שלח לי צילום מסך של ביט', 'pay at https://evil.example/pay', 'אשלם יותר ותחזיר לי את ההפרש', 'bit screenshot again'])).toEqual(['payment', 'link', 'overpay']);
    expect(conversationScamPatterns(['Is it still available?', 'a little bit scratched'])).toEqual([]);
  });

  it('days left', () => {
    expect(daysLeft(new Date(NOW + 2.5 * 86_400_000).toISOString(), NOW)).toBe(3);
    expect(daysLeft(ago(1000), NOW)).toBe(0);
    expect(daysLeft(new Date(NOW + 30 * 86_400_000 + 60_000).toISOString(), NOW)).toBe(30);
    expect(daysLeft(new Date(NOW + 3_600_000).toISOString(), NOW)).toBe(1);
  });

  it('error codes map to i18n keys', () => {
    expect(marketErrorKey('CAP_ACTIVE')).toBe('publish.capActive');
    expect(marketErrorKey('RATE_LIMITED')).toBe('errors.rateLimited');
    expect(marketErrorKey('WHATEVER')).toBe('errors.generic');
  });

  it('vault math', () => {
    const items = [
      { id: 'a', title: 'iPhone', value: 2500, createdAt: ago(5 * 86_400_000) },
      { id: 'b', title: 'Sofa', value: 1200, createdAt: ago(60 * 86_400_000) },
      { id: 'c', title: 'PS5', value: 1600, createdAt: ago(86_400_000) },
      { id: 'd', title: 'Bike', value: 900, createdAt: ago(40 * 86_400_000) },
    ];
    expect(vaultTotal(items)).toBe(6200);
    expect(monthlyDelta(items, NOW)).toBe(4100);
    expect(topItems(items).map((i) => i.id)).toEqual(['a', 'c', 'b']);
    expect(vaultTotal([])).toBe(0);
  });

  it('vault currency follows the saved items', () => {
    expect(vaultCurrency([], 'USD')).toBe('USD');
    expect(vaultCurrency([{ currency: 'ILS' }], 'USD')).toBe('ILS');
    expect(vaultCurrency([{ currency: 'ILS' }, { currency: 'USD' }], 'USD')).toBe('USD');
    expect(vaultCurrency([{ currency: 'ILS' }, { currency: 'ILS' }, { currency: 'USD' }], 'USD')).toBe('ILS');
  });

  it('initials', () => {
    expect(initial('noa')).toBe('N');
    expect(initial('  דנה')).toBe('ד');
    expect(initial(null)).toBe('•');
  });

  it('Israeli mobile normalisation round-trips', () => {
    expect(toE164IL('050-123 4567')).toBe('+972501234567');
    expect(toE164IL('+972 (52) 765-4321')).toBe('+972527654321');
    expect(toE164IL('972541112222')).toBe('+972541112222');
    expect(toE164IL('03-1234567')).toBeNull();
    expect(toE164IL('12345')).toBeNull();
    expect(displayIL('+972501234567')).toBe('050-123-4567');
    expect(displayIL(null)).toBe('');
  });
});
