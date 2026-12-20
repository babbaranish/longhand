import { remember } from "./cache";
import { isCommon } from "./common-words";
import { dialogueRanges, isInside, plain, splitSentences, wordsIn } from "./text";
import type { ParagraphFinding } from "./types";

const NEARBY = 40;
const LONG = 40;
/** People run on when they talk. */
const LONG_IN_SPEECH = 60;

/** Pairs that English allows: "she had had enough", "I told you you could". */
const ALLOWED_PAIR = new Set(["had", "that", "her", "you"]);
/** Small words nobody doubles on purpose, so a pair is a slip even inside speech ("no no no" is not). */
const SMALL_WORD = new Set(
  "a an the of to in on at for and or but if with from by as is was were are be it he she they we his my your their its this".split(" "),
);

const isCapital = (word: string) => /^\p{Lu}/u.test(word);

function doubledWords(paragraph: string): ParagraphFinding[] {
  const words = wordsIn(paragraph);
  const speech = dialogueRanges(paragraph);
  const findings: ParagraphFinding[] = [];
  for (let i = 1; i < words.length; i++) {
    const first = words[i - 1];
    const word = first.text.toLowerCase();
    let last = i - 1;
    while (
      words[last + 1]?.text.toLowerCase() === word &&
      !paragraph.slice(words[last].end, words[last + 1].start).trim()
    ) {
      last++;
    }
    if (last === i - 1) continue;
    const slip = SMALL_WORD.has(word);
    const deliberate = ALLOWED_PAIR.has(word) || isCapital(words[i].text) || isInside(speech, first.start);
    if (slip || !deliberate) {
      const excerpt = paragraph.slice(first.start, words[last].end);
      findings.push({
        kind: "repetition",
        rule: "RepeatedWord",
        start: first.start,
        end: words[last].end,
        excerpt,
        message: `“${first.text}” appears twice in a row. That is easy to miss when rereading, unless you meant it.`,
        // Across a line break the single word would take the break away too, so that edit is left to the writer.
        suggestions: excerpt.includes("\n") ? [] : [first.text],
      });
    }
    i = last + 1;
  }
  return findings;
}

function longSentences(paragraph: string): ParagraphFinding[] {
  const words = wordsIn(paragraph);
  if (words.length <= LONG) return [];
  const speech = dialogueRanges(paragraph);
  return splitSentences(paragraph).flatMap(({ start, end }): ParagraphFinding[] => {
    const inside = words.filter((word) => word.start >= start && word.end <= end);
    if (inside.length <= LONG) return [];
    const spoken = inside.filter((word) => isInside(speech, word.start)).length;
    if (spoken * 2 > inside.length && inside.length <= LONG_IN_SPEECH) return [];
    return [
      {
        kind: "long_sentence",
        rule: "LongSentence",
        start,
        end,
        excerpt: paragraph.slice(start, end),
        message: `This sentence runs to ${inside.length} words. A long one can carry a mood. If a reader might lose the thread, a pause somewhere could help.`,
        suggestions: [],
      },
    ];
  });
}

/** Words with a capital in the middle of a sentence. */
function namesIn(paragraph: string): string[] {
  const starts = new Set(splitSentences(paragraph).map(({ start }) => start));
  return wordsIn(paragraph)
    .filter(({ start, text }) => {
      if (!isCapital(text)) return false;
      const opening = /["“‘'(\s]*$/.exec(paragraph.slice(Math.max(0, start - 4), start))![0];
      return !/["“‘'(]/.test(opening) && !starts.has(start);
    })
    .map(({ text }) => plain(text));
}

/** `before` holds the words leading up to the paragraph. */
function nearbyRepeats(before: string[], paragraph: string): ParagraphFinding[] {
  const words = wordsIn(paragraph);
  const run = [...before, ...words.map(({ text }) => plain(text))];
  const seen = new Map<string, { at: number; echo: boolean }>();
  const findings: ParagraphFinding[] = [];
  run.forEach((word, at) => {
    if (isCommon(word) || !/\p{L}/u.test(word)) return;
    const last = seen.get(word);
    const gap = last ? at - last.at : Infinity;
    const echo = gap <= NEARBY;
    seen.set(word, { at, echo });
    // Next to each other, or "shoulder to shoulder", is on purpose. A cluster is worth mentioning once.
    if (!echo || gap <= 2 || last!.echo || at < before.length) return;
    const { start, end, text } = words[at - before.length];
    findings.push({
      kind: "repetition",
      rule: "NearbyRepeat",
      start,
      end,
      excerpt: text,
      message: `“${text}” also appears ${gap} words earlier. An echo can be deliberate. If it is not, another word may read more smoothly.`,
      suggestions: [],
    });
  });
  return findings;
}

const single = new Map<string, ParagraphFinding[]>();
const nearby = new Map<string, ParagraphFinding[]>();
const names = new Map<string, string[]>();

/** The checks that need no grammar engine. One list per paragraph. */
export function ownFindings(paragraphs: string[]): ParagraphFinding[][] {
  const known = new Set(paragraphs.flatMap((paragraph) => remember(names, paragraph, () => namesIn(paragraph))));
  let before: string[] = [];
  return paragraphs.map((paragraph) => {
    const alone = remember(single, paragraph, () => [...doubledWords(paragraph), ...longSentences(paragraph)]);
    const context = before;
    const repeats = remember(nearby, `${context.join(" ")}\n${paragraph}`, () => nearbyRepeats(context, paragraph));
    // Twice the distance, to tell the second of a cluster from the third.
    before = [...before, ...wordsIn(paragraph).map(({ text }) => plain(text))].slice(-2 * NEARBY);
    return [...alone, ...repeats.filter(({ excerpt }) => !known.has(plain(excerpt)))].sort((a, b) => a.start - b.start);
  });
}
