/**
 * Deterministic Smart Listing Pack copy (spec §7.4 step 9): Yad2 (HE), Facebook Marketplace
 * (HE in Israel, EN elsewhere) and eBay (EN), from ICU templates incl. the chosen modular answers.
 * `yad2_desc_he` is always passed through the Yad2 scrubber.
 */
import type { Condition, Region } from '../pricing/types.ts';
import { formatIcu } from './icu.ts';
import { scrubYad2 } from './yad2Scrub.ts';

export interface ListingCopyInput {
  brand: string | null;
  model: string | null;
  variant: string | null;
  /** Generic item name when unbranded (e.g. "Wooden dining table"). */
  fallbackName: { en: string; he: string };
  condition: Condition;
  answers: { en: string[]; he: string[] };
  region: Region;
  isBundle: boolean;
  photoCount: number;
}

export interface ListingCopy {
  yad2_title_he: string;
  yad2_desc_he: string;
  fb_title: string;
  fb_desc: string;
  ebay_title_en: string;
  ebay_desc_en: string;
}

const T = {
  condHe: '{c, select, like_new {כמו חדש} good {במצב טוב} fair {במצב סביר} other {לחלקים}}',
  condEn: '{c, select, like_new {Like new} good {Good condition} fair {Fair condition} other {For parts / not working}}',
  yad2Title: '{name} – {cond}',
  yad2Desc:
    '{name} {cond}.\n{answers}.{bundle, select, yes {\nנמכר כחבילה — המחיר כולל את כל הפריטים.} other {}}\n{photos, plural, one {תמונה אחת מצורפת} other {# תמונות מצורפות}}, צולמו עכשיו.\nאיסוף עצמי. אפשר לפנות בוואטסאפ.',
  fbDescHe:
    '{name} {cond}.\n{answers}.{bundle, select, yes {\nנמכר כחבילה.} other {}}\nאיסוף עצמי · תשלום רק במסירה אחרי בדיקת הפריט.',
  fbDescEn:
    '{name} — {cond}.\n{answers}.{bundle, select, yes {\nSold as a bundle.} other {}}\nLocal pickup · pay in person after checking the item.',
  ebayTitle: '{name} - {cond}',
  ebayDesc:
    '{name} — {cond}.\nDetails: {answers}.{bundle, select, yes {\nSold as a bundle; all pictured items included.} other {}}\n{photos, plural, one {# actual photo} other {# actual photos}} of the item for sale.',
};

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** eBay hard limit is 80 characters; trim on a word boundary. */
export function clampTitle(title: string, max = 80): string {
  if (title.length <= max) return title;
  const cut = title.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : title.slice(0, max)).trim();
}

export function itemName(input: Pick<ListingCopyInput, 'brand' | 'model' | 'variant' | 'fallbackName'>, lang: 'en' | 'he'): string {
  const branded = clean([input.brand, input.model, input.variant].filter(Boolean).join(' '));
  return branded || input.fallbackName[lang];
}

export function generateListingCopy(input: ListingCopyInput): ListingCopy {
  const nameEn = itemName(input, 'en');
  const nameHe = itemName(input, 'he');
  const base = { c: input.condition, bundle: input.isBundle ? 'yes' : 'no', photos: input.photoCount };
  const condHe = formatIcu(T.condHe, base, 'he');
  const condEn = formatIcu(T.condEn, base, 'en');
  const he = { ...base, name: nameHe, cond: condHe, answers: input.answers.he.join(' · ') };
  const en = { ...base, name: nameEn, cond: condEn, answers: input.answers.en.join(' · ') };
  const israel = input.region === 'IL';

  return {
    yad2_title_he: clampTitle(formatIcu(T.yad2Title, he, 'he'), 60),
    yad2_desc_he: scrubYad2(formatIcu(T.yad2Desc, he, 'he')),
    fb_title: clampTitle(israel ? formatIcu(T.yad2Title, he, 'he') : formatIcu(T.ebayTitle, en, 'en'), 100),
    fb_desc: israel ? formatIcu(T.fbDescHe, he, 'he') : formatIcu(T.fbDescEn, en, 'en'),
    ebay_title_en: clampTitle(formatIcu(T.ebayTitle, en, 'en')),
    ebay_desc_en: formatIcu(T.ebayDesc, en, 'en'),
  };
}
