import { describe, expect, it } from "vitest";
import { findMatches, replacementFor } from "@/lib/find";

const find = (text: string, query: string, options: { matchCase?: boolean; wholeWord?: boolean } = {}) =>
  findMatches(text, { query, matchCase: false, wholeWord: false, ...options });

const spans = (text: string, query: string, options?: { matchCase?: boolean; wholeWord?: boolean }) =>
  find(text, query, options).map(({ start, end }) => text.slice(start, end));

describe("findMatches", () => {
  it("returns nothing for an empty query", () => {
    expect(find("anything at all", "")).toEqual([]);
  });

  it("ignores case by default and respects it when asked", () => {
    expect(find("The the THE", "the")).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
    expect(find("The the THE", "the", { matchCase: true })).toEqual([{ start: 4, end: 7 }]);
  });

  it("matches whole words only when asked, treating underscores and digits as word characters", () => {
    const text = "cat concatenate cat's cat_ 1cat cat";
    expect(spans(text, "cat", { wholeWord: true })).toEqual(["cat", "cat", "cat"]);
    expect(find(text, "cat", { wholeWord: true }).map((m) => m.start)).toEqual([0, 16, 32]);
  });

  it("counts letters from any script as word characters", () => {
    expect(find("café café", "caf", { wholeWord: true })).toEqual([]);
    expect(find("naïve naive", "naive", { wholeWord: true })).toEqual([{ start: 6, end: 11 }]);
  });

  it("keeps combining marks inside a word when matching whole words", () => {
    // The Hindi word for Ram is inside रामायण and रामा, so it is not a whole word there.
    expect(spans("राम रामायण रामा राम", "राम", { wholeWord: true })).toEqual(["राम", "राम"]);
    // A decomposed "café" is one word, so "cafe" does not match inside it.
    expect(find("cafe\u0301 cafe", "cafe", { wholeWord: true })).toEqual([{ start: 6, end: 10 }]);
  });

  it("keeps apostrophes and emoji as word boundaries", () => {
    expect(spans("don't 😀don", "don", { wholeWord: true })).toEqual(["don", "don"]);
  });

  it("handles surrogate pairs on both sides of a whole word", () => {
    // U+1D400 (bold capital A) is a letter, so "cat" after it is not a whole word.
    expect(find("\u{1D400}cat cat", "cat", { wholeWord: true })).toEqual([{ start: 6, end: 9 }]);
    // An emoji is not a letter, so the word still stands alone.
    expect(find("\u{1F600}cat", "cat", { wholeWord: true })).toEqual([{ start: 2, end: 5 }]);
  });

  it("treats curly and straight apostrophes and quotes as equal", () => {
    expect(spans("Don\u2019t stop", "don't")).toEqual(["Don\u2019t"]);
    expect(spans("Don't stop", "don\u2019t")).toEqual(["Don't"]);
    expect(spans("\u201CHi\u201D he said", '"hi"')).toEqual(["\u201CHi\u201D"]);
  });

  it("returns non-overlapping matches from left to right", () => {
    expect(find("aaaa", "aa")).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  it("matches special characters literally", () => {
    expect(spans("a.*b ab a*b", ".*")).toEqual([".*"]);
    expect(spans("f(x) \\ y", "(x)")).toEqual(["(x)"]);
    expect(spans("price $5 [draft]", "[draft]")).toEqual(["[draft]"]);
  });

  it("gives correct offsets when lowercasing changes length", () => {
    // "İ" lowercases to two code units, so offsets must still point at the original text.
    expect(find("İstanbul istanbul", "İSTANBUL")).toEqual([{ start: 0, end: 8 }]);
    expect(find("İ i İ", "İ")).toEqual([
      { start: 0, end: 1 },
      { start: 4, end: 5 },
    ]);
  });

  it("scans a million characters in under 200 ms", () => {
    const text = "lorem ipsum dolor sit amet ".repeat(40_000);
    const started = performance.now();
    const hits = find(text, "dolor");
    const elapsed = performance.now() - started;
    expect(hits).toHaveLength(40_000);
    expect(elapsed).toBeLessThan(200);
  });
});

describe("replacementFor", () => {
  const loose = (found: string, replacement: string) => replacementFor(found, replacement, false);

  it("capitalises the first letter when the found text starts with a capital", () => {
    expect(loose("The old captain", "the old skipper")).toBe("The old skipper");
    expect(loose("the old captain", "the old skipper")).toBe("the old skipper");
    expect(loose("the old Captain", "the old skipper")).toBe("the old skipper");
    expect(loose("the old captain", "Marta")).toBe("Marta");
    // One capital letter is a word that starts with a capital, not a word in capitals.
    expect(loose("I", "we")).toBe("We");
  });

  it("uses capitals when all of the found text is in capitals", () => {
    expect(loose("THE OLD CAPTAIN", "the old skipper")).toBe("THE OLD SKIPPER");
    expect(loose("DON\u2019T", "do not")).toBe("DO NOT");
  });

  it("uses the text as typed with match case on", () => {
    expect(replacementFor("The captain", "the skipper", true)).toBe("the skipper");
    expect(replacementFor("CAPTAIN", "Skipper", true)).toBe("Skipper");
  });

  it("knows accents, composed or not, and scripts without capitals", () => {
    expect(loose("\u00C9mile", "\u00E9lan")).toBe("\u00C9lan");
    expect(loose("E\u0301mile", "e\u0301lan")).toBe("E\u0301lan");
    expect(loose("\u00C9T\u00C9", "\u00E0 no\u00EBl")).toBe("\u00C0 NO\u00CBL");
    expect(loose("\u0928\u0926\u0940", "river")).toBe("river");
  });

  it("leaves digits alone", () => {
    expect(loose("3 Cats", "four dogs")).toBe("four dogs");
    expect(loose("Three cats", "3 dogs")).toBe("3 dogs");
    expect(loose("1984", "the year")).toBe("the year");
  });

  it("looks past a quote at the start", () => {
    expect(loose("\u201CThe captain", "\u201Cthe skipper")).toBe("\u201CThe skipper");
    expect(loose('"The', "a")).toBe("A");
    expect(loose("The", "'tis")).toBe("'Tis");
  });

  it("allows an empty replacement", () => {
    expect(loose("The", "")).toBe("");
    expect(loose("THE", "")).toBe("");
  });
});
