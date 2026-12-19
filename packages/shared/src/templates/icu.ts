/**
 * Minimal, dependency-free ICU MessageFormat subset for deterministic he/en listing copy (spec §7.4 step 9):
 *   {name}                                     — argument
 *   {name, select, a {…} b {…} other {…}}      — select
 *   {name, plural, =0 {…} one {…} other {…}}   — plural (Intl.PluralRules), `#` = the number
 * Runs identically on Hermes, Node and Deno. Unknown/absent arguments render as an empty string.
 */
export type IcuValue = string | number | null | undefined;

interface Cursor {
  s: string;
  i: number;
}

function readUntil(c: Cursor, stop: string): string {
  const start = c.i;
  while (c.i < c.s.length && !stop.includes(c.s[c.i]!)) c.i++;
  return c.s.slice(start, c.i);
}

/** Reads a balanced `{…}` block starting at `c.i` (which must be '{') and returns its inner text. */
function readBlock(c: Cursor): string {
  if (c.s[c.i] !== '{') throw new SyntaxError(`ICU: expected '{' at ${c.i}`);
  let depth = 0;
  const start = c.i + 1;
  for (; c.i < c.s.length; c.i++) {
    if (c.s[c.i] === '{') depth++;
    else if (c.s[c.i] === '}' && --depth === 0) {
      c.i++;
      return c.s.slice(start, c.i - 1);
    }
  }
  throw new SyntaxError('ICU: unbalanced braces');
}

function parseCases(body: string): Map<string, string> {
  const c: Cursor = { s: body, i: 0 };
  const cases = new Map<string, string>();
  while (c.i < c.s.length) {
    readUntil(c, '=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789');
    if (c.i >= c.s.length) break;
    const key = readUntil(c, ' {').trim();
    readUntil(c, '{');
    cases.set(key, readBlock(c));
  }
  return cases;
}

export function formatIcu(pattern: string, args: Record<string, IcuValue>, locale: 'he' | 'en'): string {
  let out = '';
  const c: Cursor = { s: pattern, i: 0 };
  while (c.i < c.s.length) {
    out += readUntil(c, '{');
    if (c.i >= c.s.length) break;
    const inner = readBlock(c);
    const firstComma = inner.indexOf(',');
    if (firstComma < 0) {
      const v = args[inner.trim()];
      out += v === null || v === undefined ? '' : String(v);
      continue;
    }
    const name = inner.slice(0, firstComma).trim();
    const rest = inner.slice(firstComma + 1);
    const secondComma = rest.indexOf(',');
    const type = rest.slice(0, secondComma).trim();
    const cases = parseCases(rest.slice(secondComma + 1));
    const value = args[name];
    if (type === 'select') {
      const chosen = cases.get(String(value)) ?? cases.get('other') ?? '';
      out += formatIcu(chosen, args, locale);
    } else if (type === 'plural') {
      const n = Number(value ?? 0);
      const chosen =
        cases.get(`=${n}`) ?? cases.get(new Intl.PluralRules(locale === 'he' ? 'he-IL' : 'en-US').select(n)) ?? cases.get('other') ?? '';
      out += formatIcu(chosen.replaceAll('#', String(n)), args, locale);
    } else {
      throw new SyntaxError(`ICU: unsupported argument type "${type}"`);
    }
  }
  return out;
}
