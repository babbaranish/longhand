import type { SearchOptions } from "@/lib/types";

// Runs in the browser and on the server, so no imports beyond types.
const CURLY = /[\u2018-\u201F]/g;
const WORD = /^[\p{L}\p{N}\p{M}_]$/u; // marks belong to the word: Hindi vowel signs, decomposed accents

/** The editor curls quotes as you type, so curly and straight forms must match. Length-preserving. */
const straight = (s: string) => s.replace(CURLY, (c) => ("\u2018\u2019\u201A\u201B".includes(c) ? "'" : '"'));

const wordBefore = (text: string, at: number) => WORD.test([...text.slice(Math.max(0, at - 2), at)].at(-1) ?? "");
const wordAfter = (text: string, at: number) => WORD.test([...text.slice(at, at + 2)][0] ?? "");

/**
 * What takes the place of a found text. With "Match case" off it keeps the capitals: "The" stays a capitalised word and
 * "THE" stays in capitals.
 */
export function replacementFor(found: string, replacement: string, matchCase: boolean): string {
  if (matchCase) return replacement;
  const capitals = found.match(/\p{Lu}/gu)?.length ?? 0;
  if (capitals > 1 && !/\p{Ll}/u.test(found)) return replacement.toUpperCase();
  // Past an opening quote or bracket, but not past a number: "3 Cats" does not start with a capital.
  if (!/^[^\p{L}\p{N}]*\p{Lu}/u.test(found)) return replacement;
  return replacement.replace(/^[^\p{L}\p{N}]*\p{L}/u, (start) => start.toUpperCase());
}

/** Folds one character at a time. Each folded unit remembers the source span it came from. */
function foldByCharacter(text: string, fold: (s: string) => string) {
  let hay = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const ch of text) {
    const folded = fold(ch);
    hay += folded;
    for (let k = 0; k < folded.length; k++) {
      from.push(at);
      to.push(at + ch.length);
    }
    at += ch.length;
  }
  return { hay, from, to };
}

/** Literal, non-overlapping matches as offsets into `text`. Never builds a regular expression from the query. */
export function findMatches(text: string, { query, matchCase, wholeWord }: SearchOptions) {
  if (!query) return [];
  const fold = (s: string) => straight(matchCase ? s : s.toLowerCase());
  const whole = fold(text);
  // Lowercasing can change length ("İ" becomes two code units), so then match per character.
  const map = whole.length === text.length ? null : foldByCharacter(text, fold);
  const hay = map ? map.hay : whole;
  const needle = map ? [...query].map(fold).join("") : fold(query);

  const hits: { start: number; end: number }[] = [];
  let i = hay.indexOf(needle);
  while (i !== -1) {
    const last = i + needle.length - 1;
    const start = map ? map.from[i] : i;
    const end = map ? map.to[last] : last + 1;
    if (!wholeWord || (!wordBefore(text, start) && !wordAfter(text, end))) {
      hits.push({ start, end });
      i = hay.indexOf(needle, last + 1);
    } else {
      i = hay.indexOf(needle, i + 1);
    }
  }
  return hits;
}
