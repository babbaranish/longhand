import { describe, expect, it } from "vitest";
import { type Block, paragraph, SCENE_BREAK } from "@/lib/import/blocks";
import { findChapters, isChapterLine } from "@/lib/import/chapters";
import { readText } from "@/lib/import/text";

const para = (text: string, more: Partial<Block> = {}): Block => ({ node: paragraph([{ type: "text", text }]), ...more });
const head = (rank: number, text: string): Block => ({ node: { type: "heading", attrs: { level: Math.max(1, rank) }, content: text ? [{ type: "text", text }] : [] }, rank });
const titles = (blocks: Block[]) => findChapters(blocks).chapters.map((chapter) => chapter.title);

describe("isChapterLine", () => {
  it.each(["Chapter 1", "CHAPTER ONE", "Chapter twenty-one: The door", "Chapter XIV", "chapter 3 - Rain", "Chapter 4 The Door", "Ch. 2", "Chapter 1\nThe door", "Prologue", "EPILOGUE: After", "Acknowledgments"])("takes %j", (line) =>
    expect(isChapterLine(line)).toBe(true));
  it.each(["Chapter 3 was the worst of them.", "Chapter 3 was the worst", "Chapters", "Chapter", "Chapter and verse", "Chapter Onerous", "The prologue was long", "Prologue to a fight", "Part two"])("leaves %j", (line) =>
    expect(isChapterLine(line)).toBe(false));
});

describe("findChapters", () => {
  it("splits by Heading 1 and takes a title above the chapters as the book's", () => {
    const found = findChapters([head(0, "My Book"), head(1, "Rain"), para("One two."), head(2, "Later"), para("Three."), head(1, "Sun"), para("Four.")]);
    expect(found).toMatchObject({ title: "My Book", by: "headings" });
    expect(found.chapters.map(({ title, words }) => [title, words])).toEqual([["Rain", 4], ["Sun", 1]]);
    expect(found.whole.content).toHaveLength(6);
  });

  it("uses the highest heading that repeats when Heading 1 is only the title", () => {
    const found = findChapters([head(1, "My Book"), head(2, "Rain"), para("a"), head(3, "x"), head(2, "Sun"), para("b")]);
    expect(found.title).toBe("My Book");
    expect(found.chapters.map((chapter) => chapter.title)).toEqual(["Rain", "Sun"]);
  });

  it("keeps text before the first chapter", () => {
    expect(titles([para("For Mum"), head(1, "Rain"), para("a"), head(1, "Sun"), para("b")])).toEqual(["Opening pages", "Rain", "Sun"]);
    expect(titles([{ node: SCENE_BREAK }, head(1, "Rain"), para("a"), head(1, "Sun")])).toEqual(["Rain", "Sun"]);
  });

  it("finds typed chapter lines, and drops a number that the app writes itself", () => {
    const found = findChapters(["Chapter 1: Rain", "a b", "CHAPTER TWO", "c", "Chapter IX: Sun", "d", "Epilogue", "e"].map((line) => para(line)));
    expect(found.by).toBe("lines");
    expect(found.chapters.map((chapter) => chapter.title)).toEqual(["Rain", "Chapter 2", "Chapter IX: Sun", "Epilogue"]);
  });

  it("counts past unnumbered chapters, and keeps a number that starts again", () => {
    const of = (lines: string[]) => titles(lines.flatMap((line) => [head(1, line), para("a")]));
    expect(of(["Prologue", "Chapter One\nRain", "Interlude", "Chapter Two\nSun", "Chapter One\nDust"])).toEqual(["Prologue", "Rain", "Interlude", "Sun", "Chapter One: Dust"]);
  });

  describe("bare numbers", () => {
    const lines = (...texts: string[]) => findChapters(texts.map((text) => para(text)));

    it("splits where they count up from 1", () => {
      const found = lines("The Salt Road", "1", "It rained.", "2.", "She left.", "3", "Nobody came.");
      expect(found.by).toBe("lines");
      expect(found.chapters.map(({ title, words }) => [title, words])).toEqual([["Opening pages", 3], ["Chapter 1", 2], ["Chapter 2", 2], ["Chapter 3", 2]]);
      expect(found.whole.content).toHaveLength(7);
    });

    it("takes them beside a title, a prologue and parts, and leaves other numbers in the text", () => {
      expect(titles([head(1, "My Book"), para("Prologue"), para("a."), para("1"), para("b."), para("1984"), para("7"), para("c."), para("2"), para("d.")])).toEqual(["Prologue", "Chapter 1", "Chapter 2"]);
      expect(lines("Part One", "1", "a.", "Part Two", "2", "b.").chapters.map((chapter) => chapter.title)).toEqual(["Chapter 1", "Chapter 2"]);
    });

    it.each([
      ["one number alone", ["a.", "1", "b."]],
      ["a count that does not start at 1", ["a.", "4", "b.", "5", "c."]],
      ["a countdown", ["3", "a.", "2", "b.", "1", "c."]],
      ["a count that starts again", ["1", "a.", "2", "b.", "1", "c.", "2", "d."]],
      ["a column of numbers", ["a.", "1", "2", "3", "b."]],
      ["page numbers in the middle of sentences", ["She went", "1", "down to the", "2", "shore. It was", "3", "cold."]],
    ])("does not split on %s", (_, texts) => {
      expect(lines(...texts)).toMatchObject({ by: null, chapters: [{ words: texts.join(" ").split(" ").length }] });
    });

    it("leaves them alone inside chapters that have names", () => {
      expect(titles([head(1, "Rain"), para("1"), para("a."), para("2"), para("b."), head(1, "Sun"), para("c.")])).toEqual(["Rain", "Sun"]);
      expect(lines("Chapter 1", "1", "a.", "2", "b.", "Chapter 2", "c.").chapters).toHaveLength(2);
    });

    it("finds one right above a paragraph of fixed width", () => {
      const line = "The rain had been falling on the harbour since the early hours";
      const { blocks } = readText(`1\n${line}\nand would not stop.\n\n2\n${line}\nof the day.\n`);
      expect(findChapters(blocks).chapters.map((chapter) => chapter.title)).toEqual(["Chapter 1", "Chapter 2"]);
    });
  });

  it("puts a part's name at the top of the chapter that follows it", () => {
    const found = findChapters([head(1, "Part One"), head(1, "Rain"), para("a"), head(1, "Part Two: Dry"), head(1, "Sun"), para("b")]);
    expect(found.chapters.map((chapter) => chapter.title)).toEqual(["Rain", "Sun"]);
    expect(found.chapters[1].content[0]).toMatchObject({ type: "heading", content: [{ text: "Part Two: Dry" }] });
    expect(titles([head(1, "Part One"), para("a"), head(1, "Part Two"), para("b")])).toEqual(["Part One", "Part Two"]);
  });

  it("ignores a typed table of contents", () => {
    const lines = ["Chapter 1", "Chapter 2", "Chapter 1", "a", "Chapter 2", "b"];
    expect(findChapters(lines.map((line) => para(line))).chapters.map(({ title, words }) => [title, words])).toEqual([["Chapter 1", 1], ["Chapter 2", 1]]);
  });

  it("names chapters that Word only numbers", () => {
    expect(titles([head(1, ""), para("a"), head(1, ""), para("b")])).toEqual(["Chapter 1", "Chapter 2"]);
  });

  it("falls back to page breaks, then to nothing", () => {
    expect(findChapters([para("a"), para("b", { pageBreak: true })])).toMatchObject({ by: "pages", chapters: [{ title: "Chapter 1" }, { title: "Chapter 2" }] });
    expect(findChapters([para("a"), para("b")])).toMatchObject({ by: null, title: null, whole: { words: 2 } });
    expect(findChapters([])).toMatchObject({ by: null, chapters: [] });
  });

  it("loses no words, whichever way the book is split", () => {
    const found = findChapters(readText(["Dedication", "", "Part One", "", "Chapter 1", "", "a b c", "", "***", "", "d", "", "Chapter 2", "", "e"].join("\n")).blocks);
    expect(JSON.stringify(found.chapters)).toMatch(/Dedication.*Part One.*a b c.*"d".*"e"/);
    expect(JSON.stringify(found.whole)).toMatch(/Dedication.*Part One.*Chapter 1.*a b c.*"d".*Chapter 2.*"e"/);
  });

  it("keeps the whole of a heading that is too long for a title", () => {
    const long = `${"word ".repeat(80)}end`;
    const found = findChapters([head(1, "Rain"), para("a"), head(1, long), para("b")]);
    const { title, content, words } = found.chapters[1];
    expect(title.length).toBeLessThanOrEqual(300);
    expect(title).toMatch(/word\u2026$/);
    expect(content.map((node) => [node.type, node.content![0].text])).toEqual([["paragraph", long], ["paragraph", "b"]]);
    expect(words).toBe(82);
    expect(found.notes).toEqual(["1 chapter title was too long and had to be shortened. The full title is the first paragraph of the chapter."]);

    const opening = findChapters([head(0, long), head(1, "Rain"), para("a"), head(1, "Sun"), para("b")]);
    expect(opening.title).toBeNull();
    expect(JSON.stringify(opening.chapters)).toContain(long);
    expect(JSON.stringify(opening.whole)).toContain(long);
    expect(findChapters([head(1, "\u{1F600}".repeat(200)), para("a")]).chapters[0].title.isWellFormed()).toBe(true);
  });

  it("says when numbers or a typed table of contents are left out", () => {
    expect(findChapters(["Chapter 1", "Chapter 1", "a", "Chapter 2: Sun", "b"].map((line) => para(line))).notes).toEqual([
      "Numbers such as \u201cChapter 1\u201d were left out of chapter titles, because Longhand numbers chapters itself.",
      "1 line of a typed table of contents was left out.",
    ]);
    expect(findChapters([head(1, "Rain"), para("a")]).notes).toEqual([]);
  });

  it("takes strange titles quickly", () => {
    const start = performance.now();
    for (const text of ["chapter one" + " ".repeat(90), "Chapter " + "i".repeat(100), "\n".repeat(50_000) + "x"]) findChapters([para(text), head(1, text)]);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
