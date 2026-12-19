import en from './en.json';
import he from './he.json';
import { defaultCurrency, detectLanguage } from './index';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('dictionaries', () => {
  it('have identical key sets in en and he', () => {
    expect(keys(he).sort()).toEqual(keys(en).sort());
  });

  it('have no empty strings', () => {
    const empty = (o: object) => keys(o).filter((k) => k.split('.').reduce<any>((acc, p) => acc[p], o) === '');
    expect(empty(en)).toEqual([]);
    expect(empty(he)).toEqual([]);
  });

  it('carry the locked store titles', () => {
    expect(en.app.storeTitle).toBe('Tagit: Scan, Price & Sell');
    expect(he.app.storeTitle).toBe('טאגאיט – כמה זה שווה?');
  });

  // Copy source of truth: reference/tagit-design-system.md (owner instruction, Phase 2).
  it('carry the design-system coaching copy and safety banner verbatim', () => {
    expect(en.scan.coach.front).toBe('Step 1/3 · Front view — center whole item');
    expect(he.scan.coach.front).toBe('שלב 1/3 · צילום חזית — מרכזו את כל הפריט');
    expect(en.scan.coach.detail).toBe('Step 2/3 · Close-up detail — show wear or ports');
    expect(he.scan.coach.detail).toBe('שלב 2/3 · תקריב — הראו בלאי או חיבורים');
    expect(en.scan.coach.label).toBe('Step 3/3 · Extra angle, tag, or barcode (optional)');
    expect(he.scan.coach.label).toBe('שלב 3/3 · זווית נוספת, תווית או ברקוד (רשות)');
    expect(he.scan.accuracy.three).toBe('3/3 · דיוק מקסימלי');
    expect(en.listing.chatOnWhatsApp).toBe('WhatsApp Seller');
    expect(he.listing.chatOnWhatsApp).toBe('וואטסאפ למוכר');
    expect(en.listing.waSafetyBanner).toBe('Tip: Pay only in person after checking the item');
    expect(he.listing.waSafetyBanner).toBe('טיפ: שלמו רק במסירה פנים-אל-פנים, אחרי בדיקת הפריט');
    expect(en.chat.scam.payment).toBe("Screenshot isn't payment — verify funds inside your Bit/PayBox app");
    expect(he.chat.scam.payment).toBe('צילום מסך אינו תשלום — בדקו שהכסף הופיע באפליקציית ביט/פייבוקס');
    expect(en.paywall.headline).toBe('Know what everything is worth.');
  });

  it('never mentions accounting / tax screens (out of scope)', () => {
    const all = JSON.stringify([en, he]);
    expect(all).not.toMatch(/osek|bookkeeping|עוסק מורשה|הנהלת חשבונות/i);
  });
});

describe('language detection', () => {
  it('defaults to Hebrew for he/iw language or IL region', () => {
    expect(detectLanguage([{ languageCode: 'he', regionCode: 'IL' }])).toBe('he');
    expect(detectLanguage([{ languageCode: 'iw', regionCode: null }])).toBe('he');
    expect(detectLanguage([{ languageCode: 'en', regionCode: 'IL' }])).toBe('he');
  });
  it('defaults to English otherwise', () => {
    expect(detectLanguage([{ languageCode: 'en', regionCode: 'US' }])).toBe('en');
    expect(detectLanguage([])).toBe('en');
  });
  it('maps currency to language', () => {
    expect(defaultCurrency('he')).toBe('ILS');
    expect(defaultCurrency('en')).toBe('USD');
  });
});
