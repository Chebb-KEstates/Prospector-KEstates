/**
 * Free-text search, shared by the unit and lead lists.
 *
 * Every word must match: the input is split on spaces and each word has to be
 * found in at least one of the searched fields ("sidra 130" finds unit 130 in
 * Sidra, in any order). A word is matched as a substring, case-insensitive.
 *
 * Phone numbers are matched on their digits, so any common way of typing one
 * finds it: "+971 50 446 5708", "0504465708", "504465708". Numbers longer than
 * a UAE local number are compared on their last 9 digits (the part after the
 * country code or trunk 0); shorter ones need at least 6 digits, so typing a
 * unit number like "130" doesn't also pull in every phone containing 130.
 * Phones are only searched when the caller may see owner data.
 */

const PHONE_INPUT = /^[+\d\s()\-.]+$/;
const MIN_PHONE_DIGITS = 6;
const LOCAL_DIGITS = 9;
const MAX_WORDS = 8;

const likeEscape = (s: string) => s.replace(/[\\%_]/g, m => '\\' + m);

/** Digits to look for in a phone column, or null if the word isn't phone-like. */
export function phoneDigits(word: string): string | null {
  if (!PHONE_INPUT.test(word)) return null;
  const digits = word.replace(/\D/g, '');
  const core = digits.length > LOCAL_DIGITS ? digits.slice(-LOCAL_DIGITS) : digits.replace(/^0+/, '');
  return core.length >= MIN_PHONE_DIGITS ? core : null;
}

/** The words to match. A whole input that looks like one phone number stays one word. */
export function searchWords(search: string): string[] {
  const s = search.trim();
  if (!s) return [];
  if (/\s/.test(s) && PHONE_INPUT.test(s) && s.replace(/\D/g, '').length >= 7) return [s];
  return s.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}

/**
 * SQL for the search: one `( … OR … )` group per word, ANDed by the caller.
 * `textFields` are SQL expressions (NULL-safe) joined into one haystack;
 * `phoneFields` are columns holding phone digits (plain or JSON text).
 */
export function searchClauses(
  search: string, textFields: string[], phoneFields: string[],
): { clauses: string[]; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const haystack = `LOWER(CONCAT_WS(' ', ${textFields.join(', ')}))`;
  for (const word of searchWords(search)) {
    const ors: string[] = [];
    if (!/\s/.test(word)) {
      ors.push(`${haystack} LIKE LOWER(?)`);
      params.push(`%${likeEscape(word)}%`);
    }
    const digits = phoneFields.length > 0 ? phoneDigits(word) : null;
    if (digits) {
      for (const f of phoneFields) { ors.push(`${f} LIKE ?`); params.push(`%${digits}%`); }
    }
    // A multi-word phone the caller may not search by matches nothing.
    clauses.push(ors.length > 0 ? `(${ors.join(' OR ')})` : '1 = 0');
  }
  return { clauses, params };
}
