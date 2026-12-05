// Text helpers shared by indexing, querying and highlighting.

/**
 * Lowercase and strip diacritics one character at a time, so the result has
 * exactly the same length as the input and offsets map 1:1 back onto the
 * original text (õ→o, ä→a, š→s ... all stay a single character).
 */
export function fold(text) {
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    out += base.length === ch.length ? base : ch.toLowerCase().slice(0, ch.length).padEnd(ch.length, ' ');
  }
  return out;
}

/**
 * Splits a user query into terms. Double quotes keep a phrase together;
 * everything else splits on whitespace. Empty terms are dropped.
 */
export function parseQuery(query) {
  const terms = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (const m of String(query ?? '').matchAll(re)) {
    const term = (m[1] ?? m[2]).trim();
    if (term) terms.push(term);
  }
  return terms;
}

/**
 * Finds every occurrence of any needle in text (matching on folded text) and
 * returns the text as segments: [{ text, match }]. Overlapping hits merge.
 * The caller renders segments with textContent, never as HTML.
 */
export function highlight(text, needles) {
  if (!text) return [];
  const folded = fold(text);
  const ranges = [];
  for (const needle of needles.map(fold).filter(Boolean)) {
    // Mirror the search: terms shorter than 3 characters only match at the
    // start of a word, so "c2" is not marked inside a wallet address.
    const wordStartOnly = [...needle].length < 3;
    let from = 0;
    for (;;) {
      const at = folded.indexOf(needle, from);
      if (at === -1) break;
      if (!wordStartOnly || at === 0 || !/[\p{L}\p{N}]/u.test(folded[at - 1])) {
        ranges.push([at, at + needle.length]);
      }
      from = at + 1;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  const segments = [];
  let pos = 0;
  for (const [start, end] of merged) {
    if (start > pos) segments.push({ text: text.slice(pos, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    pos = end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), match: false });
  return segments;
}
