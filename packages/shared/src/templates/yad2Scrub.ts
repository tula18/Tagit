/**
 * Yad2 description scrubber (spec §7.4 step 9): Yad2 EULA §7 bans URLs and phone numbers in the
 * description. Any whitespace-delimited token containing a match of the spec regex is removed whole
 * (so "example.com/x" can't survive as "example/x"); "אפשר לפנות בוואטסאפ" stays allowed.
 */
export const YAD2_BANNED = /https?:\/\/|www\.|\.co\.il|\.com|wa\.me|0\d{1,2}-?\d{7}/gi;

/** Same pattern without the global flag (safe for repeated `.test`). */
const BANNED_TEST = new RegExp(YAD2_BANNED.source, 'i');

/**
 * Superset of the spec phone rule: Israeli numbers written with spaces or extra dashes
 * ("054 123 4567", "054-123-4567", "+972 54-1234567") that the spec regex alone would miss.
 */
const SPACED_PHONE = /(?:\+972[\s-]?|\b0)\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g;

export function scrubYad2(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(SPACED_PHONE, ' ')
        .split(/[ \t]+/)
        .filter((token) => !BANNED_TEST.test(token))
        .join(' ')
        .trim(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function containsYad2Banned(text: string): boolean {
  return BANNED_TEST.test(text);
}
