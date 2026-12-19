import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ListingPublishRequestSchema, ListingReportRequestSchema, MarketFeedQuerySchema } from '../schemas/marketApi.ts';
import { detectScamPatterns, findUrls, isAllowedUrl, maskUrls } from './chatSafety.ts';
import { CITIES, cityById, nearestCity } from './cities.ts';
import { displayKm, haversineKm, snapToGrid } from './geo.ts';
import { moderateText, normalizeText } from './moderation.ts';

describe('normalizeText', () => {
  it('strips niqqud/cantillation and folds final letters', () => {
    assert.equal(normalizeText('אֶקְדָּח'), 'אקדח');
    assert.equal(normalizeText('שָׁלוֹם'), 'שלומ');
    assert.equal(normalizeText('ךםןףץ'), 'כמנפצ');
    assert.equal(normalizeText('תו״ב־ג׳'), 'תוב ג');
  });
  it('maps Cyrillic/Greek homoglyphs and full-width forms to Latin', () => {
    assert.equal(normalizeText('Таѕеr'), 'taser');
    assert.equal(normalizeText('ΤΑЅΕR'), 'taser');
    assert.equal(normalizeText('ｇｕｎ'), 'gun');
  });
});

describe('moderateText — Guideline 1.2', () => {
  const verdict = (...t: string[]) => moderateText(...t).verdict;

  it('rejects the spec Hebrew list, incl. niqqud, final letters and attached prefixes', () => {
    for (const t of ['מוכר אקדח', 'אֶקְדָּח במצב טוב', 'רובה ציד', 'כלי נשק', 'תחמושת 9 מ"מ', 'סכין קפיצית חדשה', 'טייזר', 'ריטלין', 'קנאביס רפואי', 'תעודת זהות', 'והאקדח כלול', 'לנשק']) {
      assert.equal(verdict(t), 'reject', t);
    }
    // Final-letter forms in the listing still match the folded term list.
    assert.equal(verdict('סכין קפיצית'), 'reject');
  });

  it('rejects the spec English list incl. homoglyph, leetspeak and spaced evasions', () => {
    for (const t of ['Gun for sale', 'guns', 'AMMO box', 'taser', 'oxy 30', 'xanax', 'weed', 'g.u.n', 'w e e d', 'gυn', 'Tаѕer', 'x4nax', 'Glock pistol']) {
      assert.equal(verdict(t), 'reject', t);
    }
  });

  it('does not flag look-alike words or legit items', () => {
    for (const t of [
      'ארובה לקמין', // chimney contains רובה
      'massage gun Theragun', // massage gun
      'Bosch heat gun', 'glue gun', 'אקדח דבק חם', 'אקדח עיסוי', 'רובה מים לילדים', 'אקדח מסמרים',
      'weed trimmer Makita', 'oxygen concentrator',
      'כיסוי לתעודת זהות', 'begun',
      'נשקף נוף לים', 'Sony WH-1000XM5', 'כדורי טניס', 'little bit used', 'אייפון 15 פרו',
    ]) {
      assert.equal(verdict(t), 'ok', t);
    }
  });

  it('queues counterfeit / stolen cues', () => {
    for (const t of ['רפליקה מושלמת', 'העתק מדויק', 'חיקוי איכותי', 'ללא חשבונית', 'בלי שאלות', 'Replica', 'first copy', 'Super Clone AirPods', 'no receipt', 'AAA quality', 'mirror 1:1']) {
      assert.equal(verdict(t), 'queue', t);
    }
    assert.equal(verdict('AAA batteries x24'), 'ok');
    assert.equal(verdict('סוללות AAA'), 'ok');
    assert.deepEqual(moderateText('replica gun').verdict, 'reject');
  });

  it('collects broker contact cues without blocking', () => {
    const r = moderateText('מחיר סיטונאי, משלוחים לכל הארץ, יש מלאי. 054-1234567 t.me/deals www.shop.co.il');
    assert.equal(r.verdict, 'ok');
    assert.deepEqual(r.contactCues.sort(), ['nationwide_shipping', 'phone', 'stock', 'telegram', 'url', 'wholesale']);
    assert.deepEqual(moderateText('+972 52 123 4567').contactCues, ['phone']);
    assert.deepEqual(moderateText('price 1500, 2 years old').contactCues, []);
    assert.deepEqual(moderateText(null, undefined, '').hits, []);
  });
});

describe('chat scam chips', () => {
  it('detects payment-screenshot cues in HE/EN', () => {
    for (const t of ['העברתי לך בביט', 'שלחתי אישור העברה', 'פייבוקס', 'sent via Bit', 'paybox ok?', 'I transferred it']) {
      assert.deepEqual(detectScamPatterns(t), ['payment'], t);
    }
    assert.deepEqual(detectScamPatterns('it is a bit scratched'), []);
  });
  it('flags non-allowlisted links and overpayment', () => {
    assert.deepEqual(detectScamPatterns('pay here https://bit-pay.xyz/abc'), ['payment', 'link']);
    assert.deepEqual(detectScamPatterns('courier: dhl-il.site/track'), ['link']);
    assert.deepEqual(detectScamPatterns('check checkcoverage.apple.com'), []);
    assert.deepEqual(detectScamPatterns('שלחתי יותר, תחזיר עודף'), ['overpay']);
    assert.deepEqual(detectScamPatterns('I overpaid, send back the difference'), ['overpay']);
    assert.deepEqual(detectScamPatterns('אשלם יותר ותחזיר לי את ההפרש'), ['overpay']);
  });
  it('masks only non-allowlisted URLs', () => {
    assert.equal(maskUrls('go www.evil.com now, see tagit.app', '[link]'), 'go [link] now, see tagit.app');
    assert.deepEqual(findUrls('none here'), []);
    assert.equal(isAllowedUrl('https://www.tagit.app/x'), true);
    assert.equal(isAllowedUrl('https://sub.checkcoverage.apple.com'), true);
    assert.equal(isAllowedUrl('https://tagit.app.evil.com'), false);
  });
});

describe('geo', () => {
  it('snaps to ~500 m cell centres, stable inside a cell', () => {
    const a = snapToGrid(32.0853, 34.7818);
    const b = snapToGrid(32.0855, 34.782);
    assert.deepEqual(a, b);
    assert.ok(haversineKm({ lat: 32.0853, lng: 34.7818 }, a) < 0.36); // ≤ half the cell diagonal
    const far = snapToGrid(32.0853 + 0.01, 34.7818);
    assert.notDeepEqual(a, far);
    assert.ok(Math.abs(snapToGrid(-33.86, 151.2).lat + 33.86) < 0.005);
  });
  it('computes distances and formats them', () => {
    const km = haversineKm(cityById('tel_aviv')!, cityById('haifa')!);
    assert.ok(km > 80 && km < 90, String(km));
    assert.equal(displayKm(0.42), '0.4');
    assert.equal(displayKm(12.6), '13');
  });
  it('labels points with the nearest city', () => {
    assert.equal(nearestCity(32.07, 34.79)?.id, 'tel_aviv');
    assert.equal(nearestCity(32.795, 34.99)?.id, 'haifa');
    assert.equal(nearestCity(40.7, -74), null);
    assert.equal(new Set(CITIES.map((c) => c.id)).size, CITIES.length);
    assert.equal(cityById('nope'), undefined);
  });
});

describe('market API schemas', () => {
  const id = '6f1c2b8e-1d2a-4b4e-9a51-3c2f5e6d7a8b';
  it('validates publish, report and feed inputs', () => {
    assert.ok(ListingPublishRequestSchema.safeParse({ scan_id: id, title: 'Sony XM5', description: '', asking_price: 900, lat: 32, lng: 34.8, city: 'Tel Aviv' }).success);
    assert.ok(!ListingPublishRequestSchema.safeParse({ scan_id: id, title: 'x', description: '', asking_price: 900, lat: 32, lng: 34.8, city: 'TA' }).success);
    assert.ok(!ListingPublishRequestSchema.safeParse({ scan_id: id, title: 'Sony', description: '', asking_price: 0, lat: 32, lng: 34.8, city: 'TA' }).success);
    assert.ok(ListingReportRequestSchema.safeParse({ listing_id: id, category: 'scam' }).success);
    assert.ok(!ListingReportRequestSchema.safeParse({ listing_id: id, category: 'meh' }).success);
    assert.equal(MarketFeedQuerySchema.parse({ lat: 32, lng: 34.8, radius_km: 10 }).offset, 0);
    assert.ok(!MarketFeedQuerySchema.safeParse({ lat: 32, lng: 34.8, radius_km: 7 }).success);
  });
});
