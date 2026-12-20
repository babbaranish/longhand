import { describe, expect, it } from "vitest";
import { parseTarget, progressSentence } from "@/components/shelf/format";
import { isDoublePress, lettering, spineHeight, spineThickness, standsUpright, stepBook, targetGap } from "@/lib/spine";
import { PROJECT_TYPES } from "@/lib/types";

describe("spineThickness", () => {
  it("keeps an empty book wide enough to read and click", () => {
    expect(spineThickness(0)).toBeGreaterThanOrEqual(32);
    expect(spineThickness(-5)).toBe(spineThickness(0));
  });

  it("grows with every stretch of writing and never shrinks", () => {
    const steps = [0, 1_000, 5_000, 20_000, 50_000, 80_000, 150_000].map(spineThickness);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  });

  it("shows clear growth by 20,000 words and stays sane at 150,000 and beyond", () => {
    expect(spineThickness(20_000) - spineThickness(0)).toBeGreaterThanOrEqual(25);
    expect(spineThickness(150_000)).toBeLessThanOrEqual(150);
    expect(spineThickness(5_000_000)).toBe(200);
  });
});

describe("targetGap", () => {
  it("is the thickness still to write", () => {
    expect(targetGap(20_000, 80_000)).toBe(spineThickness(80_000) - spineThickness(20_000));
  });
  it("is nothing without a target or once it is met", () => {
    expect(targetGap(20_000, null)).toBe(0);
    expect(targetGap(90_000, 80_000)).toBe(0);
  });
});

describe("spineHeight", () => {
  it("makes a novella shorter than a novel, and varies only a little", () => {
    expect(spineHeight("novella")).toBeLessThan(spineHeight("novel"));
    const all = PROJECT_TYPES.map(spineHeight);
    expect(Math.min(...all) / Math.max(...all)).toBeGreaterThan(0.8);
  });
});

describe("lettering", () => {
  it("sets a short title larger on a thicker spine", () => {
    expect(lettering("Salt", 34, 304).size).toBeLessThan(lettering("Salt", 100, 304).size);
  });
  it("shrinks a long title on a thin spine to one line", () => {
    const long = lettering("The unabridged history of everyone who ever left this town", 40, 304);
    expect(long.size).toBeLessThan(lettering("Salt", 40, 304).size);
    expect(long.lines).toBe(1);
  });
  it("shows a long title in full on a spine wide enough for three lines", () => {
    const title = "An Extraordinarily Long Title About the Last Winter in the House by the River";
    const { lines, text } = lettering(title, 82, 304);
    expect(text).toBe(title);
    expect(lines).toBe(3);
  });
  it("never sets more lines than the spine is thick", () => {
    for (let thick = 34; thick <= 200; thick += 3) {
      for (const length of [1, 12, 30, 60, 120, 300]) {
        const { size, lines } = lettering("word ".repeat(length / 5 + 1).slice(0, length), thick, 256);
        expect(size * 1.2 * lines).toBeLessThan(thick);
      }
    }
  });
  it("cuts a title only when nothing smaller fits, and says so", () => {
    const { text, size, lines } = lettering("word ".repeat(60), 82, 304);
    expect(size).toBe(14);
    expect(lines).toBe(3);
    expect(text).toMatch(/[a-z]…$/);
    expect(text.length).toBeLessThan(120);
  });
  it("counts wide scripts as wide", () => {
    expect(lettering("海".repeat(20), 60, 304).size).toBeLessThan(lettering("a".repeat(20), 60, 304).size);
  });
});

describe("standsUpright", () => {
  it("is only for wide scripts, not for curly quotes", () => {
    expect(standsUpright("潮の道")).toBe(true);
    expect(standsUpright("The Keeper’s “Salt” Road")).toBe(false);
  });
});

// Two rows of three books, each 50 wide with a 2px gap.
const books = [0, 400].flatMap((top) => [0, 52, 104].map((left) => ({ left, top, width: 50 })));

describe("stepBook", () => {
  it("moves along the shelf and stops at the ends", () => {
    expect(stepBook(books, 0, "ArrowRight")).toBe(1);
    expect(stepBook(books, 2, "ArrowRight")).toBe(3);
    expect(stepBook(books, 0, "ArrowLeft")).toBe(0);
    expect(stepBook(books, 2, "End")).toBe(5);
    expect(stepBook(books, 4, "Home")).toBe(0);
  });
  it("moves between shelves to the nearest book", () => {
    expect(stepBook(books, 2, "ArrowDown")).toBe(5);
    expect(stepBook(books, 4, "ArrowUp")).toBe(1);
    expect(stepBook(books, 1, "ArrowUp")).toBe(1);
  });
  it("ignores other keys", () => expect(stepBook(books, 1, "a")).toBeNull());
});

describe("isDoublePress", () => {
  const first = { x: 100, y: 200, at: 1_000 };
  it("goes by place and time alone", () => {
    expect(isDoublePress(first, { x: 103, y: 198, at: 1_250 })).toBe(true);
    expect(isDoublePress(first, { x: 100, y: 200, at: 1_700 })).toBe(false);
    expect(isDoublePress(first, { x: 130, y: 200, at: 1_250 })).toBe(false);
  });
});

describe("progressSentence", () => {
  const stats = (today: number, streak: number) => ({ today, streak, week: 0, month: 0, days: [] });
  it("says what is written, what is left and the run of days", () => {
    expect(progressSentence(stats(420, 6), 500)).toBe("420 words today, 80 to go. 6 days in a row.");
    expect(progressSentence(stats(1, 1), 500)).toBe("1 word today, 499 to go.");
    expect(progressSentence(stats(1_200, 1), 500)).toBe("1,200 words today, past your goal of 500.");
    expect(progressSentence(stats(500, 1), 500)).toBe("500 words today, which meets your goal.");
    expect(progressSentence(stats(0, 6), 500)).toBe("No words yet today, 500 to go. 6 days in a row so far.");
    expect(progressSentence(stats(0, 0), 0)).toBe("No words yet today.");
    expect(progressSentence(stats(30, 0), 0)).toBe("30 words today.");
  });
});

describe("parseTarget", () => {
  it("reads typed numbers, and empty as no target", () => {
    expect(parseTarget("80,000")).toBe(80_000);
    expect(parseTarget(" 80 000 ")).toBe(80_000);
    expect(parseTarget("")).toBeNull();
  });
  it("refuses anything the server would refuse", () => {
    for (const bad of ["0", "-5", "1.5", "lots", "5000001"]) expect(parseTarget(bad)).toBeUndefined();
  });
});
