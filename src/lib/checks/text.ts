export interface Range {
  start: number;
  end: number;
}

/** A word is the same thing here as in src/lib/words.ts, with its place in the text. */
const WORD = /(?:[\p{L}\p{N}]\p{M}*)+(?:['’\-‑.](?:[\p{L}\p{N}]\p{M}*)+)*/gu;

export function wordsIn(text: string): (Range & { text: string })[] {
  return Array.from(text.matchAll(WORD), (m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
}

/** The word itself: no capitals, no possessive, one kind of apostrophe. */
export const plain = (word: string) => word.toLowerCase().replaceAll("’", "'").replace(/'s$/, "");

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

// Intl.Segmenter knows punctuation and quotes, but not abbreviations or speech tags. These join its pieces back up.
const ABBREVIATION =
  /(?<![\p{L}\p{M}\p{N}])(?:mr|mrs|ms|mx|dr|st|prof|rev|fr|capt|cpt|sgt|lt|col|gen|maj|cmdr|insp|hon|messrs|e\.g|i\.e|vs|cf)\.$/iu;
const INITIAL = /(?<![\p{L}\p{M}\p{N}'’])[A-HJ-Z]\.$/u;
const ENDS_IN_SPEECH = /[!?.]["”’']$/u;
const SPEECH_TAG =
  /^(?:(?:the|an?|his|her|their|my|old) )?(?:[\p{L}\p{M}'’.-]+ ){1,2}(?:said|says|asked|asks|cried|called|shouted|whispered|muttered|murmured|replied|answered|yelled|snapped|screamed)(?![\p{L}])/iu;
const STARTS_SMALL = /^["“‘'(]*\p{Ll}/u;

export function splitSentences(text: string): Range[] {
  const sentences: Range[] = [];
  // Same length, so every position still fits: the segmenter does not see "…" as an ending.
  for (const { segment, index } of segmenter.segment(text.replaceAll("…", "."))) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const start = index + segment.indexOf(trimmed);
    const end = start + trimmed.length;
    const last = sentences.at(-1);
    const before = last && text.slice(last.start, last.end);
    const joins =
      before !== undefined &&
      !text.slice(last!.end, start).includes("\n") &&
      (STARTS_SMALL.test(trimmed) ||
        ABBREVIATION.test(before) ||
        INITIAL.test(before) ||
        (ENDS_IN_SPEECH.test(before) && SPEECH_TAG.test(trimmed)));
    if (joins) last!.end = end;
    else sentences.push({ start, end });
  }
  return sentences;
}

// Double quotes run to their partner, or to the end for a speech that carries on into the next paragraph.
// Single quotes look like apostrophes, so they only count when the speech closes on punctuation.
const SPEECH = /“[^”]*”?|"[^"]*"?|(?<![\p{L}\p{M}\p{N}])[‘'](?=\p{L})[^]{0,2000}?[.,!?…\u2014\u2013-][’'](?!\p{L})/gu;

export function dialogueRanges(text: string): Range[] {
  return Array.from(text.matchAll(SPEECH), (m) => ({ start: m.index, end: m.index + m[0].length }));
}

export const isInside = (ranges: Range[], position: number) =>
  ranges.some((range) => range.start <= position && position < range.end);

/** An estimate from spelling: groups of vowels, less the silent endings. Right on average, not for every word. */
export function syllables(word: string): number {
  const letters = word.toLowerCase();
  // "didn't" has a beat that "don't" does not.
  const extra = /[^aeiouyr]n['’]t$/.test(letters) ? 1 : 0;
  const voiced = letters
    .replace(/['’].*$/, "")
    .replace(/(?:[^laeiouysxzcgh]es|[^tdaeiouy]ed|[^laeiouy]e)$/, "")
    .replace(/^y/, "")
    .replace("eau", "o");
  return Math.max(1, (voiced.match(/[aeiouy]{1,2}/g)?.length ?? 0) + extra);
}
