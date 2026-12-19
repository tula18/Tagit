/**
 * Tagit Market dev seed (spec §11 Phase 4): 40 listings across Tel Aviv / Gush Dan (Tel Aviv,
 * Ramat Gan, Givatayim, Herzliya, Rishon LeZion) and Haifa, 10 sellers, authentic HE/EN copy, ₪
 * prices, verified scan snapshots, and photos uploaded to the local `dev-public-listings` bucket.
 *
 *   pnpm seed:market        (local stack must be running: `pnpm db:start`)
 *
 * Idempotent: removes every *@seed.tagit.local user (cascades scans/listings/threads) and the seed
 * photo prefixes before inserting. Refuses to run unless APP_ENV=dev and SUPABASE_URL is local.
 */
import { createClient } from '@supabase/supabase-js';

import { cityById, snapToGrid } from '../../packages/shared/src/market/index.ts';
import { SEED_ITEMS } from './seed_items.mjs';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
if (Deno.env.get('APP_ENV') !== 'dev' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url) || !key) {
  console.error('✖ seed_israel_market runs only against the local dev stack (APP_ENV=dev, SUPABASE_URL=http://127.0.0.1:54321, SUPABASE_SERVICE_ROLE_KEY set).');
  Deno.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const BUCKET = 'dev-public-listings';
const DOMAIN = 'seed.tagit.local';

type Item = (typeof SEED_ITEMS)[number];
const ITEM = Object.fromEntries(SEED_ITEMS.map((i) => [i.key, i])) as Record<string, Item>;

const SELLERS = [
  { handle: 'noa', name: 'נועה כ.', city: 'tel_aviv', wa: '+972500000101', locale: 'he' },
  { handle: 'yossi', name: 'יוסי ל.', city: 'ramat_gan', wa: '+972500000102', locale: 'he' },
  { handle: 'maya', name: 'Maya R.', city: 'tel_aviv', wa: null, locale: 'en' },
  { handle: 'avi', name: 'אבי מ.', city: 'givatayim', wa: '+972500000104', locale: 'he' },
  { handle: 'daniel', name: 'Daniel S.', city: 'herzliya', wa: '+972500000105', locale: 'en' },
  { handle: 'shira', name: 'שירה ב.', city: 'rishon_lezion', wa: '+972500000106', locale: 'he' },
  { handle: 'omer', name: 'עומר ח.', city: 'haifa', wa: '+972500000107', locale: 'he' },
  { handle: 'lior', name: 'ליאור א.', city: 'haifa', wa: null, locale: 'he' },
  { handle: 'tamar', name: 'Tamar G.', city: 'tel_aviv', wa: '+972500000109', locale: 'en' },
  { handle: 'eitan', name: 'איתן פ.', city: 'ramat_gan', wa: '+972500000110', locale: 'he' },
] as const;

const CITY_NAME: Record<string, { he: string; en: string }> = Object.fromEntries(
  ['tel_aviv', 'ramat_gan', 'givatayim', 'herzliya', 'rishon_lezion', 'haifa'].map((id) => [id, { he: cityById(id)!.he, en: cityById(id)!.en }]),
);

interface SeedListing {
  item: string;
  seller: number;
  city: string;
  price: number;
  lang: 'he' | 'en';
  cond: 'like_new' | 'good' | 'fair';
  title: string;
  desc: string;
  ageH: number;
  verified?: boolean;
  sold?: number;
}

// prettier-ignore
const LISTINGS: SeedListing[] = [
  { item: 'sony_xm5', seller: 0, city: 'tel_aviv', price: 890, lang: 'he', cond: 'like_new', ageH: 2, title: 'אוזניות Sony WH-1000XM5 כמו חדשות', desc: 'קניתי לפני 8 חודשים ב-KSP, כמעט לא בשימוש. מגיעות עם הקופסה, הנרתיק והכבל. ביטול רעשים מושלם. איסוף מפלורנטין.' },
  { item: 'sony_xm5', seller: 2, city: 'tel_aviv', price: 1100, lang: 'en', cond: 'good', ageH: 30, title: 'Sony WH-1000XM5 – black, great condition', desc: 'Used daily on the train for a year. Small scuff on the headband, battery still lasts ~28h. Case and cable included. Pickup near Dizengoff Center.' },
  { item: 'sony_xm5', seller: 6, city: 'haifa', price: 950, lang: 'he', cond: 'good', ageH: 70, title: 'Sony XM5 שחורות + נרתיק', desc: 'במצב טוב מאוד, מוכר כי עברתי לאוזניות ספורט. אפשר לבדוק במקום, כרמל מרכזי.' },
  { item: 'ps5_slim', seller: 1, city: 'ramat_gan', price: 1450, lang: 'he', cond: 'like_new', ageH: 5, title: 'פלייסטיישן 5 סלים עם כונן + 2 שלטים', desc: 'גרסת דיסק, באחריות עד מרץ. כולל שני שלטי DualSense ו-FC 25. מעשנים לא בבית. ברמת גן ליד הבורסה.' },
  { item: 'ps5_slim', seller: 4, city: 'herzliya', price: 1750, lang: 'en', cond: 'good', ageH: 48, title: 'PS5 Slim Digital + extra controller', desc: 'Digital edition, works perfectly. Comes with original box and a white DualSense. Herzliya Pituach, evenings only.' },
  { item: 'ps5_slim', seller: 7, city: 'haifa', price: 1650, lang: 'he', cond: 'good', ageH: 120, title: 'PS5 סלים במצב מצוין', desc: 'שומר על הקונסולה כמו על הבבת של העין. כולל שלט אחד ומעמד אנכי. חיפה, נווה שאנן.' },
  { item: 'airpods_pro2', seller: 3, city: 'givatayim', price: 620, lang: 'he', cond: 'like_new', ageH: 8, title: 'AirPods Pro 2 USB-C מקוריות עם קבלה', desc: 'נקנו בiDigital, יש חשבונית. אפשר לבדוק מספר סידורי באתר של אפל לפני הקנייה. גבעתיים, ליד סינמה סיטי.' },
  { item: 'airpods_pro2', seller: 8, city: 'tel_aviv', price: 700, lang: 'en', cond: 'good', ageH: 26, title: 'AirPods Pro 2 (Lightning) – genuine', desc: 'Original Apple, serial checks out on checkcoverage. Ear tips replaced last month. Happy to pair-test in person.' },
  { item: 'iphone15pro', seller: 0, city: 'tel_aviv', price: 3150, lang: 'he', cond: 'like_new', ageH: 12, title: 'אייפון 15 פרו 256GB טיטניום טבעי', desc: 'סוללה 94%, תמיד עם מגן מסך וכיסוי. נקנה בארץ, לא מוגן ולא נעול. מגיע עם קופסה מקורית.' },
  { item: 'iphone15pro', seller: 5, city: 'rishon_lezion', price: 3400, lang: 'he', cond: 'good', ageH: 90, title: 'iPhone 15 Pro כחול 256GB', desc: 'שריטה קטנה בצד, מסך מושלם. מחליפה ל-16. ראשון לציון מערב, ליד הקניון.' },
  { item: 'iphone15pro', seller: 4, city: 'herzliya', price: 3600, lang: 'en', cond: 'like_new', ageH: 200, title: 'iPhone 15 Pro 256GB Black Titanium', desc: 'Bought in the US, eSIM only — please check it works with your carrier. 91% battery. Herzliya, near the train station.' },
  { item: 'nespresso_vertuo', seller: 1, city: 'ramat_gan', price: 290, lang: 'he', cond: 'good', ageH: 3, title: 'מכונת נספרסו ורטואו נקסט', desc: 'עובדת מצוין, עברה ניקוי אבנית. מוכר כי קיבלנו מכונה במתנה. כולל 10 קפסולות.' },
  { item: 'nespresso_vertuo', seller: 9, city: 'ramat_gan', price: 400, lang: 'he', cond: 'like_new', ageH: 50, title: 'נספרסו ורטואו נקסט אפורה – חדשה באריזה', desc: 'קיבלנו שתיים לחתונה, אחת עדיין סגורה בניילון. אפשר לבוא לראות ברמת גן.' },
  { item: 'nespresso_vertuo', seller: 6, city: 'haifa', price: 350, lang: 'he', cond: 'good', ageH: 160, title: 'Vertuo Next + מקציף חלב', desc: 'שימוש של שנה, הכל תקין. המקציף Aeroccino במצב מעולה. חיפה, אחוזה.' },
  { item: 'dyson_v15', seller: 2, city: 'tel_aviv', price: 1550, lang: 'en', cond: 'good', ageH: 6, title: 'Dyson V15 Detect – laser head + all tools', desc: 'Moving abroad, must go this week. Battery holds about 50 min on eco. Bought at Shekem Electric, receipt available.' },
  { item: 'dyson_v15', seller: 5, city: 'rishon_lezion', price: 1950, lang: 'he', cond: 'like_new', ageH: 75, title: 'שואב דייסון V15 Detect כמו חדש', desc: 'בשימוש חודשיים בלבד, באחריות יבואן רשמי. כולל מתקן תלייה ואת כל הראשים.' },
  { item: 'dyson_v15', seller: 7, city: 'haifa', price: 2100, lang: 'he', cond: 'good', ageH: 300, title: 'דייסון V15 – סוללה חדשה', desc: 'החלפתי סוללה במעבדה מורשית לפני חודש (יש חשבונית). מצב טוב מאוד.' },
  { item: 'ikea_kallax', seller: 3, city: 'givatayim', price: 180, lang: 'he', cond: 'good', ageH: 1, title: 'כוננית קאלאקס 4x4 לבנה', desc: 'מפורקת ומוכנה לאיסוף, כל הברגים בשקית. קומה 2 בלי מעלית בגבעתיים.' },
  { item: 'ikea_kallax', seller: 8, city: 'tel_aviv', price: 250, lang: 'en', cond: 'good', ageH: 40, title: 'IKEA KALLAX 4x4 + 6 boxes', desc: 'White, includes six DRÖNA boxes. You pick up and disassemble — I can help. Old North, Tel Aviv.' },
  { item: 'ikea_kallax', seller: 6, city: 'haifa', price: 200, lang: 'he', cond: 'fair', ageH: 220, title: 'קאלאקס 4x4 בצבע עץ', desc: 'יש סימני שימוש בפינות, יציבה לגמרי. חייב לפנות עד סוף החודש.' },
  { item: 'ikea_poang', seller: 0, city: 'tel_aviv', price: 190, lang: 'he', cond: 'good', ageH: 9, title: 'כורסת פואנג עם כרית אפורה', desc: 'נוחה מאוד, הכרית נשטפה. אין כתמים. איסוף מיפו ד׳.' },
  { item: 'ikea_poang', seller: 4, city: 'herzliya', price: 260, lang: 'en', cond: 'like_new', ageH: 100, title: 'IKEA POÄNG armchair + footstool', desc: 'Birch veneer with beige cushion, footstool included. Barely used in a guest room.' },
  { item: 'trek_fx2', seller: 9, city: 'ramat_gan', price: 1500, lang: 'he', cond: 'good', ageH: 14, title: 'אופני Trek FX 2 Disc מידה M', desc: 'עברו טיפול בחנות לפני חודש, בלמי דיסק הידראוליים. כולל מנעול ופנסים. רמת גן, ליד פארק הלאומי.' },
  { item: 'trek_fx2', seller: 6, city: 'haifa', price: 1900, lang: 'he', cond: 'like_new', ageH: 60, title: 'טרק FX 2 כמעט חדשים', desc: 'רכבתי פחות מ-200 ק״מ. מידה L, מתאים לגובה 1.80+. חיפה, בת גלים.' },
  { item: 'xiaomi_scooter', seller: 5, city: 'rishon_lezion', price: 1150, lang: 'he', cond: 'good', ageH: 20, title: 'קורקינט שיאומי 4 פרו + קסדה', desc: 'טווח אמיתי של כ-40 ק״מ, צמיגים חדשים. מגיע עם קסדה ומנעול. תו תקן ישראלי.' },
  { item: 'xiaomi_scooter', seller: 2, city: 'tel_aviv', price: 1400, lang: 'en', cond: 'like_new', ageH: 130, title: 'Xiaomi Scooter 4 Pro – Israeli standard', desc: 'Israeli import with the standards sticker, insured until June. 600 km on the clock.' },
  { item: 'nike_af1', seller: 8, city: 'tel_aviv', price: 220, lang: 'en', cond: 'like_new', ageH: 4, title: 'Nike Air Force 1 \'07 – EU 43', desc: 'Worn twice, wrong size for me. Original box and receipt from Terminal X.' },
  { item: 'nike_af1', seller: 1, city: 'ramat_gan', price: 300, lang: 'he', cond: 'good', ageH: 80, title: 'נייקי אייר פורס 1 לבנות מידה 44', desc: 'נוקו מקצועית, נראות טוב מאוד. אפשר למדוד ברמת גן.' },
  { item: 'jordan1_mid', seller: 4, city: 'herzliya', price: 420, lang: 'en', cond: 'good', ageH: 36, title: 'Air Jordan 1 Mid – Chicago colorway', desc: 'Bought at Nike Ramat Aviv, receipt available. Light creasing, otherwise clean.' },
  { item: 'jordan1_mid', seller: 3, city: 'givatayim', price: 500, lang: 'he', cond: 'like_new', ageH: 140, title: 'ג׳ורדן 1 מיד מידה 42 עם קופסה', desc: 'נעלתי פעם אחת. מקוריות עם קבלה מפוט לוקר. בדיקה במקום מתקבלת בברכה.' },
  { item: 'macbook_air_m2', seller: 2, city: 'tel_aviv', price: 3050, lang: 'en', cond: 'good', ageH: 18, title: 'MacBook Air M2 13" 8GB/256GB Midnight', desc: '128 battery cycles, Hebrew/English keyboard. Upgraded to a Pro for work. Charger included.' },
  { item: 'macbook_air_m2', seller: 9, city: 'ramat_gan', price: 3500, lang: 'he', cond: 'like_new', ageH: 110, title: 'מקבוק אייר M2 16GB זיכרון', desc: '16GB/512GB, כמו חדש, 40 מחזורי סוללה. מקלדת חרוטה עברית. רמת גן, בורסה.' },
  { item: 'macbook_air_m2', seller: 7, city: 'haifa', price: 3300, lang: 'he', cond: 'good', ageH: 250, title: 'MacBook Air M2 כסוף', desc: 'שומש לתואר בטכניון, מצב טוב מאוד. כולל מטען וכיסוי.' },
  { item: 'switch_oled', seller: 0, city: 'tel_aviv', price: 920, lang: 'he', cond: 'good', ageH: 22, title: 'נינטנדו סוויץ׳ OLED + זלדה', desc: 'כולל משחק Tears of the Kingdom ומגן מסך. ג׳ויקונים בלי דריפט.' },
  { item: 'switch_oled', seller: 5, city: 'rishon_lezion', price: 1100, lang: 'he', cond: 'like_new', ageH: 66, title: 'סוויץ׳ OLED לבן באחריות', desc: 'באחריות יבואן עד אוגוסט. מוכר כי הילדים עברו ל-PS5.' },
  { item: 'switch_oled', seller: 6, city: 'haifa', price: 1000, lang: 'he', cond: 'good', ageH: 180, title: 'Nintendo Switch OLED + 3 משחקים', desc: 'מריו קארט, סמאש ופוקימון. חיפה, קריית חיים.' },
  { item: 'sony_xm5', seller: 9, city: 'ramat_gan', price: 990, lang: 'he', cond: 'good', ageH: 400, title: 'Sony WH-1000XM5 כסופות', desc: 'עובדות מושלם, הכריות קצת שחוקות. מחיר סופי.' },
  // Sold (feed the tagit_sold comps + My Listings history).
  { item: 'ps5_slim', seller: 3, city: 'givatayim', price: 1600, lang: 'he', cond: 'good', ageH: 500, sold: 1550, title: 'PS5 סלים – נמכר', desc: 'נמכר דרך טאגאיט.' },
  { item: 'airpods_pro2', seller: 0, city: 'tel_aviv', price: 650, lang: 'he', cond: 'good', ageH: 450, sold: 630, title: 'AirPods Pro 2 – נמכרו', desc: 'נמכרו דרך טאגאיט.' },
  { item: 'dyson_v15', seller: 9, city: 'ramat_gan', price: 1800, lang: 'he', cond: 'good', ageH: 380, sold: 1750, title: 'דייסון V15 – נמכר', desc: 'נמכר דרך טאגאיט.' },
];

/** Deterministic jitter (±~1.2 km) so listings in one city don't stack on one point. */
function jitter(i: number): { dLat: number; dLng: number } {
  const a = Math.sin(i * 12.9898) * 43758.5453;
  const b = Math.sin(i * 78.233) * 12543.123;
  return { dLat: (a - Math.floor(a) - 0.5) * 0.022, dLng: (b - Math.floor(b) - 0.5) * 0.026 };
}
const id = (prefix: string, n: number) => `5eed${prefix}00-0000-4000-8000-${String(n).padStart(12, '0')}`;
const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

// 1. Clean previous seed.
const existing = await must(db.auth.admin.listUsers({ page: 1, perPage: 1000 }), 'list users');
for (const u of existing.users.filter((u) => u.email?.endsWith(`@${DOMAIN}`))) {
  await must(db.from('listings').delete().eq('user_id', u.id), 'delete listings');
  await must(db.auth.admin.deleteUser(u.id), 'delete user');
}
const oldPhotos = await must(db.storage.from(BUCKET).list('', { limit: 1000 }), 'list photos');
const seedDirs = oldPhotos.filter((o) => o.name.startsWith('5eed')).map((o) => o.name);
for (const dir of seedDirs) {
  const files = await must(db.storage.from(BUCKET).list(dir), 'list seed dir');
  if (files.length) await must(db.storage.from(BUCKET).remove(files.map((f) => `${dir}/${f.name}`)), 'remove photos');
}

// 2. Sellers (profiles are created by the auth trigger, then filled in).
const sellerIds: string[] = [];
for (const s of SELLERS) {
  const { user } = await must(
    db.auth.admin.createUser({ email: `${s.handle}@${DOMAIN}`, email_confirm: true, user_metadata: { seed: true } }),
    `create ${s.handle}`,
  );
  const city = cityById(s.city)!;
  const pt = snapToGrid(city.lat, city.lng);
  await must(
    db.from('profiles').update({
      display_name: s.name,
      whatsapp_e164: s.wa,
      city: s.locale === 'he' ? city.he : city.en,
      locale: s.locale,
      location: `SRID=4326;POINT(${pt.lng} ${pt.lat})`,
    }).eq('id', user!.id),
    `profile ${s.handle}`,
  );
  sellerIds.push(user!.id);
}

// 3. Photos (shared per item).
const photoDir = new URL('./photos/', import.meta.url);
const photoBytes = new Map<string, Uint8Array>();
for (const item of SEED_ITEMS) for (const n of [0, 1]) photoBytes.set(`${item.key}_${n}`, await Deno.readFile(new URL(`${item.key}_${n}.webp`, photoDir)));

// 4. Scans (verified snapshots) + listings.
let i = 0;
for (const l of LISTINGS) {
  i++;
  const item = ITEM[l.item]!;
  const seller = sellerIds[l.seller]!;
  const scanId = id('5c', i);
  const listingId = id('11', i);
  const city = cityById(l.city)!;
  const j = jitter(i);
  const pt = snapToGrid(city.lat + j.dLat, city.lng + j.dLng);
  const verified = l.verified ?? i % 7 !== 0;
  const eligible = !item.clone;
  const created = iso(l.ageH);
  const stageA = {
    brand: item.brand,
    model: item.model,
    category: item.category,
    canonical_key: `${item.brand}|${item.model}`.toLowerCase().replace(/\s+/g, '-'),
    is_screen_or_stock_photo: false,
    photos_match_same_item: true,
    safety_ok: true,
    is_sellable_item: true,
  };
  const valuation = {
    quickSale: item.p25,
    fairPrice: item.median,
    topDollar: item.p75,
    currency: 'ILS',
    proof: 'sold',
    n: 14,
    effectiveCondition: l.cond,
    badge: { eligible, failed: [...(eligible ? [] : ['high_clone']), ...(verified ? [] : ['not_camera'])] },
    marketBlocked: false,
    canonicalKey: stageA.canonical_key,
  };
  await must(
    db.from('scans').insert({
      id: scanId,
      user_id: seller,
      status: 'complete',
      scan_tier: 'full',
      photo_paths: [`users/${seller}/scans/${scanId}/front.webp`],
      stage_a_json: stageA,
      valuation_json: valuation,
      comps_json: [],
      currency: 'ILS',
      region: 'IL',
      counted: true,
      in_vault: true,
      created_at: created,
    }),
    `scan ${i}`,
  );

  const paths = [`${listingId}/0.webp`, `${listingId}/1.webp`];
  for (const [n, p] of paths.entries()) {
    await must(db.storage.from(BUCKET).upload(p, photoBytes.get(`${l.item}_${n}`)!, { contentType: 'image/webp', upsert: true }), `photo ${p}`);
  }
  await must(
    db.from('listings').insert({
      id: listingId,
      user_id: seller,
      scan_id: scanId,
      snap_brand: item.brand,
      snap_model: item.model,
      snap_category: item.category,
      snap_condition: l.cond,
      snap_p25: item.p25,
      snap_median: item.median,
      snap_p75: item.p75,
      snap_comps_hash: `seed-${l.item}`,
      snap_badge_eligible: eligible,
      snap_live_verified: verified,
      title: l.title,
      description: l.desc,
      asking_price: l.price,
      currency: 'ILS',
      city: l.lang === 'he' ? CITY_NAME[l.city]!.he : CITY_NAME[l.city]!.en,
      location: `SRID=4326;POINT(${pt.lng} ${pt.lat})`,
      photo_paths: paths.map((p) => `public-listings/${p}`),
      status: l.sold ? 'sold' : 'active',
      moderation_status: 'approved',
      sold_price: l.sold ?? null,
      sold_at: l.sold ? iso(l.ageH - 48) : null,
      created_at: created,
      expires_at: new Date(Date.parse(created) + 30 * 86400_000).toISOString(),
    }),
    `listing ${i}`,
  );
}

// 5. Verify.
const counts = await must(db.from('listings').select('city, status, fair_price_badge').in('user_id', sellerIds), 'verify');
const byCity = counts.reduce<Record<string, number>>((m, r) => ((m[r.city] = (m[r.city] ?? 0) + 1), m), {});
const badges = counts.reduce<Record<string, number>>((m, r) => ((m[r.fair_price_badge] = (m[r.fair_price_badge] ?? 0) + 1), m), {});
console.log(`✔ seeded ${counts.length} listings from ${sellerIds.length} sellers`);
console.log('  by city:', JSON.stringify(byCity));
console.log('  badges:', JSON.stringify(badges), '· sold:', counts.filter((r) => r.status === 'sold').length);

// Price Check dev catalog → item_cache (autocomplete + no-photo valuations), via dev-tools so the comps
// come from the same MockCompsAdapter fixtures the functions use. Needs `pnpm functions:serve` running.
try {
  const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/dev-tools`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, apikey: key },
    body: JSON.stringify({ action: 'seed-price-catalog' }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(out));
  console.log(`✔ seeded ${out.seeded} Price Check catalog rows (item_cache, IL + US)`);
} catch (e) {
  console.warn('⚠ Price Check catalog not seeded (start `pnpm functions:serve`, then re-run pnpm seed:market):', e instanceof Error ? e.message : e);
}
