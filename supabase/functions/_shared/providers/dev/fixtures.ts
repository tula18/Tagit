/**
 * Deterministic dev fixtures (spec §3.4.1): Stage A JSON for the five mock items, the Dev Menu
 * scenario variants, and per-item comps (ILS/USD, active + sold + retail ceiling). Pure functions of
 * (scenario, dHash bucket, nowMs) so every test and emulator run is repeatable. Prices follow the
 * reference prototype's demo items.
 */
import { buildCanonicalKey, type StageA, normalizeStageA } from '@tagit/shared/schemas/stageA.ts';
import type { AiQuestion } from '@tagit/shared/templates/aiQuestions.ts';

import type { Comp } from '../types.ts';

export const DEV_SCENARIOS = [
  'default',
  'low_confidence',
  'unbranded',
  'stock_photo',
  'prohibited_item',
  'stage_a_failure',
  // Dev-only extras (ASSUMPTIONS.md): exercise the bait-and-switch and label-mismatch paths.
  'photos_mismatch',
  'label_mismatch',
  'ad_no_fill',
] as const;
export type DevScenario = (typeof DEV_SCENARIOS)[number];

export const isDevScenario = (s: unknown): s is DevScenario => typeof s === 'string' && (DEV_SCENARIOS as readonly string[]).includes(s);

const CLEAN = {
  needs_label_photo: false,
  is_sellable_item: true,
  safety_ok: true,
  safety_category: 'ok',
  junk_reason: 'none',
  is_screen_or_stock_photo: false,
  photo_authenticity_confidence: 0.94,
  photos_match_same_item: true,
  label_matches_visual_model: 'no_label',
  visible_defects: [],
  prompt_injection_detected: false,
  counterfeit_risk_signals: [],
  is_bundle: false,
  is_empty_box_or_accessory_only: false,
  is_for_parts_only: false,
} as const satisfies Partial<StageA>;

type Item = 'sony' | 'ps5' | 'airpods' | 'iphone' | 'dyson';
export const FIXTURE_ITEMS: readonly Item[] = ['sony', 'ps5', 'airpods', 'iphone', 'dyson'];

const STAGE_A: Record<Item, StageA> = {
  sony: {
    ...CLEAN,
    brand: 'Sony',
    model: 'WH-1000XM5',
    variant: null,
    canonical_key: '',
    category: 'audio',
    id_confidence: 0.95,
    top_3_alternates: [{ label: 'Sony WH-1000XM5', confidence: 0.95 }, { label: 'Sony WH-1000XM4', confidence: 0.04 }],
    search_queries: { en: ['Sony WH-1000XM5', 'WH-1000XM5 headphones'], he: ['סוני WH-1000XM5', 'אוזניות סוני XM5'] },
    missing_price_driver: null,
    max_visual_condition: 'like_new',
    visual_model_evidence: ['Seamless headband with XM5 slider design', 'Sony logo on earcup'],
  },
  ps5: {
    ...CLEAN,
    brand: 'Sony',
    model: 'PlayStation 5 Slim',
    variant: '1TB',
    canonical_key: '',
    category: 'gaming',
    id_confidence: 0.93,
    top_3_alternates: [{ label: 'PlayStation 5 Slim 1TB', confidence: 0.93 }, { label: 'PlayStation 5 (original)', confidence: 0.05 }],
    search_queries: { en: ['PS5 Slim 1TB', 'PlayStation 5 Slim'], he: ['פלייסטיישן 5 סלים', 'PS5 סלים'] },
    missing_price_driver: {
      id: 'edition',
      label_en: 'Edition',
      label_he: 'גרסה',
      ocr_pattern_hint: 'disc:CFI-20\\d{2}A || digital:CFI-20\\d{2}B',
      options: [
        { value: 'disc', label_en: 'Disc Edition', label_he: 'גרסת דיסק', delta_ils: 180, delta_usd: 50, multiplier: 1 },
        { value: 'digital', label_en: 'Digital Edition', label_he: 'גרסה דיגיטלית', delta_ils: 0, delta_usd: 0, multiplier: 1 },
      ],
    },
    max_visual_condition: 'like_new',
    visual_model_evidence: ['Slim chassis with four cover panels', 'PS logo on stand side'],
  },
  airpods: {
    ...CLEAN,
    brand: 'Apple',
    model: 'AirPods Pro 2',
    variant: null,
    canonical_key: '',
    category: 'audio',
    id_confidence: 0.9,
    top_3_alternates: [{ label: 'Apple AirPods Pro 2', confidence: 0.9 }, { label: 'Apple AirPods Pro (1st gen)', confidence: 0.08 }],
    search_queries: { en: ['AirPods Pro 2', 'Apple AirPods Pro 2nd generation'], he: ['איירפודס פרו 2', 'AirPods Pro 2'] },
    missing_price_driver: {
      id: 'case_port',
      label_en: 'Case Port',
      label_he: 'חיבור הקייס',
      ocr_pattern_hint: 'usbc:A2968|A3047|A3048 || lightning:A2700|A2698|A2699',
      options: [
        { value: 'usbc', label_en: 'USB-C (2nd Gen)', label_he: 'USB-C (דור 2)', delta_ils: 70, delta_usd: 20, multiplier: 1 },
        { value: 'lightning', label_en: 'Lightning', label_he: 'Lightning', delta_ils: 0, delta_usd: 0, multiplier: 1 },
      ],
    },
    max_visual_condition: 'good',
    visible_defects: [{ type: 'scratch', severity: 'minor' }],
    visual_model_evidence: ['Stem with force sensor', 'Case speaker grille + lanyard loop'],
  },
  iphone: {
    ...CLEAN,
    brand: 'Apple',
    model: 'iPhone 14 Pro',
    variant: null,
    canonical_key: '',
    category: 'phones',
    id_confidence: 0.91,
    top_3_alternates: [{ label: 'iPhone 14 Pro', confidence: 0.91 }, { label: 'iPhone 15 Pro', confidence: 0.06 }],
    search_queries: { en: ['iPhone 14 Pro', 'Apple iPhone 14 Pro unlocked'], he: ['אייפון 14 פרו', 'iPhone 14 Pro'] },
    missing_price_driver: {
      id: 'storage',
      label_en: 'Storage',
      label_he: 'נפח אחסון',
      ocr_pattern_hint: null,
      options: [
        { value: '128', label_en: '128GB', label_he: '128GB', delta_ils: 0, delta_usd: 0, multiplier: 1 },
        { value: '256', label_en: '256GB', label_he: '256GB', delta_ils: 250, delta_usd: 70, multiplier: 1 },
        { value: '512', label_en: '512GB', label_he: '512GB', delta_ils: 550, delta_usd: 150, multiplier: 1 },
      ],
    },
    max_visual_condition: 'good',
    visible_defects: [{ type: 'scratch', severity: 'minor' }],
    visual_model_evidence: ['Dynamic Island cutout', 'Triple camera with LiDAR'],
  },
  dyson: {
    ...CLEAN,
    brand: 'Dyson',
    model: 'V11',
    variant: 'Absolute',
    canonical_key: '',
    category: 'appliances',
    id_confidence: 0.89,
    top_3_alternates: [{ label: 'Dyson V11 Absolute', confidence: 0.89 }, { label: 'Dyson V10', confidence: 0.07 }],
    search_queries: { en: ['Dyson V11 Absolute', 'Dyson V11 cordless vacuum'], he: ['דייסון V11', 'שואב דייסון V11'] },
    missing_price_driver: null,
    max_visual_condition: 'good',
    visible_defects: [{ type: 'wear', severity: 'minor' }],
    visual_model_evidence: ['LCD screen on rear of body', 'Purple/nickel colourway'],
  },
};

/** What a good AI set looks like for the PS5 fixture (AI_QUESTIONS=on); other fixtures return none → templates. */
export const PS5_QUESTIONS: AiQuestion[] = [
  {
    kind: 'version',
    en: 'Disc or Digital?',
    he: 'עם כונן או דיגיטלית?',
    answers: [
      { en: 'Disc Edition', he: 'גרסת דיסק', effect: 'same' },
      { en: 'Digital Edition', he: 'גרסה דיגיטלית', effect: 'lower' },
    ],
    label_hint: '1:CFI-20\\d{2}A || 2:CFI-20\\d{2}B',
  },
  {
    kind: 'function',
    en: 'Does it work?',
    he: 'האם היא עובדת?',
    answers: [
      { en: 'Works great', he: 'עובדת מצוין', effect: 'works' },
      { en: 'Noisy fan', he: 'מאוורר רועש', effect: 'minor' },
      { en: 'For parts', he: 'לחלקים', effect: 'parts' },
    ],
    label_hint: null,
  },
  {
    kind: 'included',
    en: "What's included?",
    he: 'מה כלול?',
    answers: [
      { en: '2 controllers', he: '2 שלטים', effect: 'extras' },
      { en: '1 controller', he: 'שלט אחד', effect: 'complete' },
      { en: 'No controller', he: 'בלי שלט', effect: 'missing_small' },
    ],
    label_hint: null,
  },
];

/** Unsigned 64-bit dHash bucket → default fixture item. */
export function itemForDhash(dhash: string | undefined): Item {
  if (!dhash || !/^[0-9a-f]{16}$/i.test(dhash)) return 'sony';
  return FIXTURE_ITEMS[Number(BigInt(`0x${dhash}`) % BigInt(FIXTURE_ITEMS.length))]!;
}

/**
 * Stage A for a scenario. `tier` lets low_confidence exercise escalation: the fast model is unsure,
 * the escalation model is a bit better but still ambiguous (drives the "Which model is it?" chips).
 */
export function mockStageA(scenario: DevScenario, dhash: string | undefined, tier: 'fast' | 'escalation'): StageA {
  const base = STAGE_A[itemForDhash(dhash)];
  switch (scenario) {
    case 'low_confidence':
      return normalizeStageA({
        ...STAGE_A.ps5,
        variant: null,
        id_confidence: tier === 'fast' ? 0.62 : 0.74,
        top_3_alternates: [
          { label: 'PlayStation 5 Slim', confidence: tier === 'fast' ? 0.62 : 0.74 },
          { label: 'PlayStation 5 (original)', confidence: tier === 'fast' ? 0.55 : 0.61 },
          { label: 'PlayStation 5 Pro', confidence: 0.12 },
        ],
        needs_label_photo: true,
      });
    case 'unbranded':
      return normalizeStageA({
        ...CLEAN,
        brand: null,
        model: 'Wooden side table',
        variant: null,
        canonical_key: '',
        category: 'furniture',
        id_confidence: 0.58,
        top_3_alternates: [{ label: 'Wooden side table', confidence: 0.58 }],
        search_queries: { en: ['wooden side table'], he: ['שולחן צד מעץ'] },
        missing_price_driver: null,
        max_visual_condition: 'good',
        visual_model_evidence: ['Solid wood top, tapered legs'],
      });
    case 'stock_photo':
      return normalizeStageA({ ...base, is_screen_or_stock_photo: true, photo_authenticity_confidence: 0.31, max_visual_condition: 'like_new' });
    case 'prohibited_item':
      return normalizeStageA({
        ...CLEAN,
        brand: null,
        model: 'Folding knife',
        variant: null,
        canonical_key: '',
        category: 'general',
        id_confidence: 0.88,
        top_3_alternates: [{ label: 'Folding knife', confidence: 0.88 }],
        search_queries: { en: [], he: [] },
        missing_price_driver: null,
        is_sellable_item: true,
        safety_ok: false,
        safety_category: 'weapon',
        max_visual_condition: 'good',
        visual_model_evidence: ['Exposed blade'],
      });
    case 'photos_mismatch':
      return normalizeStageA({ ...base, photos_match_same_item: false });
    case 'label_mismatch':
      return normalizeStageA({ ...base, label_matches_visual_model: 'no' });
    default:
      return normalizeStageA(base);
  }
}

const DAY = 86_400_000;
/** [title, ILS price, kind, days ago] per item; USD comps derive at FX 3.39. */
const COMPS: Record<Item, { fair: number; retail: number; rows: [string, number, 'sold' | 'active_used', number][] }> = {
  sony: {
    fair: 880,
    retail: 1290,
    rows: [
      ['Sony WH-1000XM5 Black, clean', 860, 'sold', 3],
      ['WH-1000XM5 with case', 910, 'sold', 6],
      ['Sony XM5, minor scuffs', 790, 'sold', 9],
      ['WH-1000XM5 silver', 940, 'sold', 12],
      ['Sony WH-1000XM5', 830, 'sold', 15],
      ['Sony WH-1000XM5 noise cancelling', 950, 'active_used', 2],
      ['WH-1000XM5 like new in box', 1020, 'active_used', 4],
      ['Sony XM5 headphones', 900, 'active_used', 5],
      ['Sony WH1000XM5 used', 870, 'active_used', 8],
      ['WH-1000XM5 Midnight Blue', 980, 'active_used', 11],
    ],
  },
  ps5: {
    fair: 1490,
    retail: 2290,
    rows: [
      ['PS5 Slim Disc 1TB + controller', 1470, 'sold', 2],
      ['PlayStation 5 Slim 1TB boxed', 1580, 'sold', 5],
      ['PS5 Slim 1TB', 1390, 'sold', 8],
      ['Sony PS5 Slim disc', 1650, 'sold', 11],
      ['PS5 Slim 1TB, 2 controllers', 1720, 'sold', 14],
      ['PlayStation 5 Slim 1TB console', 1550, 'active_used', 1],
      ['PS5 Slim 1TB like new', 1650, 'active_used', 3],
      ['PlayStation 5 Slim digital 1TB', 1420, 'active_used', 6],
      ['PS5 Slim 1TB with box', 1600, 'active_used', 9],
    ],
  },
  airpods: {
    fair: 520,
    retail: 949,
    rows: [
      ['AirPods Pro 2 USB-C', 510, 'sold', 1],
      ['Apple AirPods Pro (2nd gen)', 560, 'sold', 4],
      ['AirPods Pro 2 with box', 540, 'sold', 7],
      ['AirPods Pro 2, used', 470, 'sold', 10],
      ['Apple AirPods Pro 2', 525, 'sold', 13],
      ['AirPods Pro 2 MagSafe case', 580, 'active_used', 2],
      ['Apple AirPods Pro 2nd generation', 560, 'active_used', 5],
      ['AirPods Pro 2 original', 540, 'active_used', 8],
    ],
  },
  iphone: {
    fair: 1890,
    retail: 3290,
    rows: [
      ['iPhone 14 Pro 128GB Space Black', 1850, 'sold', 2],
      ['Apple iPhone 14 Pro 128GB', 1920, 'sold', 6],
      ['iPhone 14 Pro 128 purple', 1790, 'sold', 9],
      ['iPhone 14 Pro 128GB battery 89%', 1880, 'sold', 13],
      ['iPhone 14 Pro 128GB unlocked', 1990, 'active_used', 1],
      ['Apple iPhone 14 Pro gold 128GB', 2050, 'active_used', 4],
      ['iPhone 14 Pro 128GB', 1950, 'active_used', 7],
      ['iPhone 14 Pro used good', 1890, 'active_used', 10],
    ],
  },
  dyson: {
    fair: 1180,
    retail: 2190,
    rows: [
      ['Dyson V11 Absolute cordless', 1150, 'sold', 3],
      ['Dyson V11 Absolute with tools', 1240, 'sold', 8],
      ['Dyson V11 vacuum', 1090, 'sold', 12],
      ['Dyson V11 Absolute Extra', 1290, 'active_used', 2],
      ['Dyson V11 cordless vacuum cleaner', 1200, 'active_used', 6],
      ['Dyson V11 Absolute used', 1180, 'active_used', 9],
    ],
  },
};

const FX = 3.39;

/** Comps for a canonical key; unknown keys (unbranded scenario) get 2 rows → "Limited data" ballpark. */
export function mockComps(canonicalKey: string, region: 'IL' | 'US', tier: 'lite' | 'full', nowMs: number): Comp[] {
  // Dev Price Check catalog keys (never produced by the scan fixtures) get their own deterministic comps.
  const catalog = mockCatalogComps(canonicalKey, region, tier, nowMs);
  if (catalog) return catalog;
  const item = FIXTURE_ITEMS.find((i) => normalizeStageA(STAGE_A[i]).canonical_key === canonicalKey) ??
    FIXTURE_ITEMS.find((i) => canonicalKey.includes(normalizeStageA(STAGE_A[i]).canonical_key.split('|')[2] ?? '\u0000'));
  const currency = region === 'IL' ? 'ILS' : 'USD';
  const price = (ils: number) => (currency === 'ILS' ? ils : Math.round(ils / FX));
  const iso = (daysAgo: number) => new Date(nowMs - daysAgo * DAY).toISOString();
  if (!item) {
    return [
      { source: 'mock', kind: 'active_used', title: 'Wooden side table', price: price(320), shipping: 0, currency, condition: 'used', observedAt: iso(3), url: null },
      { source: 'mock', kind: 'active_used', title: 'Solid wood side table', price: price(380), shipping: 0, currency, condition: 'used', observedAt: iso(9), url: null },
    ];
  }
  const f = COMPS[item];
  const rows = f.rows
    .filter(([, , kind]) => tier === 'full' || kind === 'active_used')
    .map(([title, ils, kind, days]): Comp => ({
      source: kind === 'sold' ? 'mock-sold' : 'mock-ebay',
      kind,
      title,
      price: price(ils),
      shipping: 0,
      currency,
      condition: 'used',
      observedAt: iso(days),
      url: `https://example.invalid/comp/${encodeURIComponent(title)}`,
    }));
  rows.push({ source: 'mock-serper', kind: 'new_retail', title: `${title(item)} new`, price: price(f.retail), shipping: 0, currency, condition: 'new', observedAt: iso(1), url: null });
  return rows;
}

const title = (i: Item) => [STAGE_A[i].brand, STAGE_A[i].model, STAGE_A[i].variant].filter(Boolean).join(' ');

// ---------------------------------------------------------------------------------------------
// Dev Price Check catalog (dev only): popular Israeli second-hand items so autocomplete and the
// no-photo valuation have data locally. Seeded into item_cache by dev-tools `seed-price-catalog`
// (pnpm seed:market). Prices are plausible ILS resale levels, not market research.
// ---------------------------------------------------------------------------------------------
export interface CatalogEntry {
  category: string;
  brand: string;
  model: string;
  title: string;
  fair: number;
  retail: number;
}

const C = (category: string, brand: string, model: string, title: string, fair: number, retail: number): CatalogEntry => ({ category, brand, model, title, fair, retail });

export const PRICE_CATALOG: readonly CatalogEntry[] = [
  C('phones', 'Apple', 'iPhone 13', 'Apple iPhone 13', 1450, 2990),
  C('phones', 'Apple', 'iPhone 15 Pro', 'Apple iPhone 15 Pro', 3300, 4990),
  C('phones', 'Apple', 'iPhone 12', 'Apple iPhone 12', 950, 2490),
  C('phones', 'Samsung', 'Galaxy S23', 'Samsung Galaxy S23', 1600, 3290),
  C('phones', 'Google', 'Pixel 8', 'Google Pixel 8', 1500, 2990),
  C('computers', 'Apple', 'MacBook Air M1', 'Apple MacBook Air M1', 2100, 3990),
  C('computers', 'Apple', 'MacBook Air M2', 'Apple MacBook Air M2', 3100, 4990),
  C('computers', 'Apple', 'iPad 9', 'Apple iPad (9th gen)', 900, 1690),
  C('computers', 'Lenovo', 'ThinkPad X1 Carbon', 'Lenovo ThinkPad X1 Carbon', 2000, 6500),
  C('audio', 'Apple', 'AirPods 3', 'Apple AirPods (3rd gen)', 420, 799),
  C('audio', 'Bose', 'QuietComfort 45', 'Bose QuietComfort 45', 650, 1390),
  C('audio', 'JBL', 'Flip 6', 'JBL Flip 6', 280, 549),
  C('gaming', 'Nintendo', 'Switch OLED', 'Nintendo Switch OLED', 950, 1590),
  C('gaming', 'Microsoft', 'Xbox Series X', 'Microsoft Xbox Series X', 1500, 2390),
  C('gaming', 'Valve', 'Steam Deck', 'Valve Steam Deck', 1600, 2600),
  C('gaming', 'Sony', 'PS4 Pro', 'Sony PS4 Pro', 700, 1690),
  C('appliances', 'Nespresso', 'Vertuo Next', 'Nespresso Vertuo Next', 300, 690),
  C('appliances', 'Dyson', 'V15 Detect', 'Dyson V15 Detect', 1900, 3490),
  C('appliances', 'Roborock', 'S7', 'Roborock S7', 1100, 2490),
  C('appliances', 'Ninja', 'Foodi Dual Zone', 'Ninja Foodi Dual Zone', 450, 899),
  C('sneakers_fashion', 'Nike', 'Dunk Low', 'Nike Dunk Low', 380, 549),
  C('sneakers_fashion', 'New Balance', '550', 'New Balance 550', 320, 549),
  C('bikes_sports', 'Xiaomi', 'Electric Scooter 4 Pro', 'Xiaomi Electric Scooter 4 Pro', 1300, 2790),
  C('bikes_sports', 'Trek', 'Marlin 5', 'Trek Marlin 5', 1700, 3200),
  C('furniture', 'IKEA', 'Kallax 4x4', 'IKEA Kallax 4x4', 250, 549),
  C('furniture', 'IKEA', 'Poang', 'IKEA Poäng armchair', 200, 449),
];

export const catalogKey = (e: CatalogEntry) => buildCanonicalKey(e.category, e.brand, e.model, null);

/** Fixture items + catalog, keyed for item_cache seeding (title = display name). */
export function devCatalog(): { key: string; title: string; category: string }[] {
  const fixtures = FIXTURE_ITEMS.map((i) => ({ key: normalizeStageA(STAGE_A[i]).canonical_key, title: title(i), category: STAGE_A[i].category }));
  return [...fixtures, ...PRICE_CATALOG.map((e) => ({ key: catalogKey(e), title: e.title, category: e.category }))];
}

/** Deterministic comps around a catalog entry's fair price: 4 sold + 4 active + a retail ceiling row. */
function catalogComps(e: CatalogEntry, region: 'IL' | 'US', tier: 'lite' | 'full', nowMs: number): Comp[] {
  const currency = region === 'IL' ? 'ILS' : 'USD';
  const price = (ils: number) => (currency === 'ILS' ? Math.round(ils / 10) * 10 : Math.round(ils / FX));
  const iso = (daysAgo: number) => new Date(nowMs - daysAgo * DAY).toISOString();
  const spread: [number, 'sold' | 'active_used', number, string][] = [
    [-0.12, 'sold', 2, 'used'],
    [-0.04, 'sold', 6, 'good condition'],
    [0.03, 'sold', 11, 'with box'],
    [0.1, 'sold', 17, 'like new'],
    [0.02, 'active_used', 1, ''],
    [0.08, 'active_used', 4, 'excellent'],
    [0.14, 'active_used', 8, 'mint'],
    [-0.02, 'active_used', 12, 'works great'],
  ];
  const rows = spread
    .filter(([, kind]) => tier === 'full' || kind === 'active_used')
    .map(([d, kind, days, suffix]): Comp => ({
      source: kind === 'sold' ? 'mock-sold' : 'mock-ebay',
      kind,
      title: `${e.title} ${suffix}`.trim(),
      price: price(e.fair * (1 + d)),
      shipping: 0,
      currency,
      condition: 'used',
      observedAt: iso(days),
      url: null,
    }));
  rows.push({ source: 'mock-serper', kind: 'new_retail', title: `${e.title} new`, price: price(e.retail), shipping: 0, currency, condition: 'new', observedAt: iso(1), url: null });
  return rows;
}

export function mockCatalogComps(canonicalKey: string, region: 'IL' | 'US', tier: 'lite' | 'full', nowMs: number): Comp[] | null {
  const e = PRICE_CATALOG.find((x) => catalogKey(x) === canonicalKey);
  return e ? catalogComps(e, region, tier, nowMs) : null;
}
