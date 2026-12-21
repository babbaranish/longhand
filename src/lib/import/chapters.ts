import type { JSONContent } from "@tiptap/core";
import { countWords } from "@/lib/words";
import { type Block, paragraph, plainText, plural, SCENE_BREAK } from "./blocks";

const UNITS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER = `\\d{1,4}|(?:${TENS.join("|")})(?:[-\\s](?:${UNITS.slice(0, 9).join("|")}))?|(?:${[...UNITS].reverse().join("|")})|(?:one |a )?hundred|[ivxlc]+`;
const ORDINAL = "(?:the\\s+)?(?:first|second|third|fourth|fifth|sixth|seventh)";
const NUMBERED = new RegExp(
  `^(?:(chapter|ch\\.)\\s*(${NUMBER})|(?:part|book|act|volume)\\s+(?:${NUMBER}|${ORDINAL}))(?![\\p{L}\\p{N}])(\\s*[:.)\\-\\u2013\\u2014|]\\s*|\\s*\\n\\s*|\\s+|$)([^]*)$`,
  "iu",
);
const NAMED = /^(?:prologue|epilogue|interlude|foreword|preface|afterword|introduction|acknowledge?ments)(?:\s*[:.\-\u2013\u2014\n]\s*\S[^]{0,80})?$/i;

/** Reads lines such as "Chapter 4: The door" and "Part two". number is null for a part. */
function numberedLine(text: string): { number: string | null; title: string } | null {
  if (text.length > 120) return null;
  const found = NUMBERED.exec(text.trim());
  if (!found) return null;
  const [, chapter, number, between, title] = found;
  // "Chapter 3 was the worst of them." is a sentence, not a heading.
  if (between.trim() === "" && !between.includes("\n") && (/^\p{Ll}/u.test(title) || /[.,;]$/.test(title))) return null;
  return { number: chapter ? number : null, title };
}

const chapterLine = (text: string) => {
  const line = numberedLine(text);
  return line?.number ? { number: line.number, title: line.title } : null;
};
const isPartLine = (text: string) => numberedLine(text)?.number === null;

export const isChapterLine = (text: string) => chapterLine(text) !== null || NAMED.test(text.trim());

const BARE = /^(\d{1,3})\.?$/;
export const isBareNumber = (text: string) => BARE.test(text.trim());

/**
 * Lines with nothing but 1, 2, 3 and so on become "Chapter 1" and so on. Page numbers and numbers in a story look the
 * same, so only when nothing else heads the chapters, the count never starts again, and the text before each number is
 * finished. One in four may lack its full stop.
 */
function readBareNumbers(all: Block[], texts: string[]) {
  const ranks = all.flatMap(({ rank }) => rank ?? []);
  if (new Set(ranks).size < ranks.length || texts.some((text) => chapterLine(text))) return;
  const found: number[] = [];
  let unfinished = 0;
  for (const [i, text] of texts.entries()) {
    const number = all[i].rank === undefined ? Number(BARE.exec(text)?.[1]) : NaN;
    if (number === 1 && found.length > 0) return;
    if (number !== found.length + 1) continue;
    if (found.length > 0) {
      if (found[found.length - 1] === i - 1) return;
      const isHeading = all[i - 1].rank !== undefined || isPartLine(texts[i - 1]);
      if (!isHeading && /[\p{L}\p{N},;-]$/u.test(texts[i - 1])) unfinished++;
    }
    found.push(i);
  }
  if (found.length < 2 || unfinished * 4 > found.length) return;
  found.forEach((at, i) => (texts[at] = `Chapter ${i + 1}`));
}

function numberOf(word: string): number {
  const text = word.toLowerCase();
  if (/^\d+$/.test(text)) return Number(text);
  if (text.endsWith("hundred")) return 100;
  const [first, second] = text.split(/[-\s]/);
  if (TENS.includes(first)) return (TENS.indexOf(first) + 2) * 10 + UNITS.indexOf(second) + 1;
  if (UNITS.includes(first)) return UNITS.indexOf(first) + 1;
  const digits = [...text].map((letter) => ({ i: 1, v: 5, x: 10, l: 50, c: 100 })[letter] ?? 0);
  return digits.reduce((sum, digit, i) => sum + (digit < (digits[i + 1] ?? 0) ? -digit : digit), 0);
}

export interface FoundChapter {
  title: string;
  content: JSONContent[];
  words: number;
}

export interface Found {
  /** The book's title, when the file opens with one. */
  title: string | null;
  /** What the chapters were found by. Null when there were none to find. */
  by: "headings" | "lines" | "pages" | null;
  chapters: FoundChapter[];
  /** What the split leaves out or changes, as full sentences. Nothing of it applies to `whole`. */
  notes: string[];
  /** Everything as one chapter, with the headings left in place. */
  whole: FoundChapter;
}

const MAX_TITLE = 300;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const shorten = (title: string) => (title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).replace(/(?:\s+\S*|[\uD800-\uDBFF])$/, "")}\u2026` : title);

/** The app numbers chapters itself, so a number that only counts them, 1, 2, 3, is left out of the title. */
function chapterTitle(text: string, next: number): string {
  const line = chapterLine(text);
  if (line && numberOf(line.number) === next) return oneLine(line.title) || `Chapter ${next}`;
  return oneLine(line ? text.replace(/\s*\n\s*/, ": ") : text);
}

const filled = (content: JSONContent[]): JSONContent[] => (content.length > 0 ? content : [paragraph([])]);
const wordsIn = (content: JSONContent[]) => countWords(content.map(plainText).join("\n"));

export function findChapters(all: Block[]): Found {
  const texts = all.map(({ node }) => (node.type === "heading" || node.type === "paragraph" ? plainText(node).trim() : ""));
  readBareNumbers(all, texts);
  // Where a file is divided into parts and nothing else, the parts are its chapters.
  const inParts = texts.some((text, i) => isChapterLine(text) || (Boolean(all[i].rank) && !isPartLine(text)));
  const isPart = (i: number) => inParts && isPartLine(texts[i]);

  const ranks = new Map<number, number>();
  let numberedRank = Infinity;
  let lines = 0;
  all.forEach(({ rank }, i) => {
    const line = isChapterLine(texts[i]);
    if (line) lines++;
    if (rank === undefined || isPart(i)) return;
    ranks.set(rank, (ranks.get(rank) ?? 0) + 1);
    if (chapterLine(texts[i])) numberedRank = Math.min(numberedRank, rank);
  });
  const byRank = [...ranks.keys()].sort((a, b) => a - b);
  const rank = numberedRank < Infinity ? numberedRank : (byRank.find((each) => ranks.get(each)! > 1) ?? byRank.find((each) => each > 0));
  const headings = rank === undefined ? 0 : ranks.get(rank)!;
  const by = lines > headings ? "lines" : headings > 0 ? "headings" : all.some((block, i) => i > 0 && block.pageBreak) ? "pages" : null;

  const starts = (i: number) => {
    if (by === "lines") return isChapterLine(texts[i]) || isPart(i);
    if (by === "headings") return all[i].rank !== undefined && (all[i].rank! <= rank! || isPart(i));
    return by === "pages" && (i === 0 || Boolean(all[i].pageBreak));
  };

  // A heading above the chapters that opens the file is the name of the book, unless it is too long to be one.
  const opens = all.length > 1 && all[0].rank !== undefined && texts[0] !== "" && oneLine(texts[0]).length <= MAX_TITLE && !isPart(0) && !isChapterLine(texts[0]);
  const title = opens && (by === "headings" ? all[0].rank! < rank! : all[0].rank! <= 1) ? oneLine(texts[0]) : null;
  const first = title === null ? 0 : 1;

  const sections: { heading: number | null; part: boolean; content: JSONContent[] }[] = [];
  for (let i = first; i < all.length; i++) {
    const start = starts(i);
    if (start || sections.length === 0) {
      const heading = start && by !== "pages" ? i : null;
      sections.push({ heading, part: heading !== null && isPart(i), content: [] });
      if (heading !== null) continue;
    }
    // A heading Word numbers by itself has no text, and outside a chapter's title it would be an empty line.
    if (texts[i] || all[i].rank === undefined) sections[sections.length - 1].content.push(all[i].node);
  }

  const lastOf = new Map(sections.map(({ heading }, i) => [heading === null ? "" : texts[heading], i]));
  const chapters: FoundChapter[] = [];
  let parts: JSONContent[] = [];
  let numbered = 0;
  const left = { contents: 0, numbers: false, shortened: 0 };
  sections.forEach(({ heading, part, content: own }, i) => {
    let content = own;
    // A heading with nothing below it that comes again later is a line of a typed table of contents.
    if (heading !== null && texts[heading] && content.length === 0 && lastOf.get(texts[heading])! > i) {
      left.contents++;
      return;
    }
    // "Part two" right above a chapter is a line of that chapter, not a chapter with nothing in it.
    if (part && content.length === 0 && i < sections.length - 1) {
      parts.push({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: texts[heading!].replace(/\s+/g, " ") }] });
      return;
    }
    if (heading === null && parts.length === 0 && content.every((node) => node.type === SCENE_BREAK.type || !plainText(node).trim())) return;
    const counted = `Chapter ${chapters.length + 1}`;
    let name = by === "pages" || by === null ? counted : "Opening pages";
    if (heading !== null) {
      const full = chapterTitle(texts[heading], numbered + 1) || counted;
      name = shorten(full);
      if (name !== full) {
        left.shortened++;
        content = [paragraph(all[heading].node.content ?? []), ...content];
      }
      const line = chapterLine(texts[heading]);
      if (line) numbered++;
      if (line?.title && full === oneLine(line.title)) left.numbers = true;
    }
    chapters.push({ title: name, content: filled([...parts, ...content]), words: wordsIn([...parts, ...content]) });
    parts = [];
  });

  const whole = all.slice(first).filter((block, i) => block.rank === undefined || texts[i + first]).map((block) => block.node);
  const notes = [
    left.shortened > 0 && `${plural(left.shortened, "chapter title")} ${left.shortened === 1 ? "was" : "were"} too long and had to be shortened. The full title is the first paragraph of the chapter.`,
    left.numbers && "Numbers such as \u201cChapter 1\u201d were left out of chapter titles, because Longhand numbers chapters itself.",
    left.contents > 0 && `${plural(left.contents, "line")} of a typed table of contents ${left.contents === 1 ? "was" : "were"} left out.`,
  ].filter((note) => typeof note === "string");
  return { title, by, chapters, notes, whole: { title: "Chapter 1", content: filled(whole), words: wordsIn(whole) } };
}
