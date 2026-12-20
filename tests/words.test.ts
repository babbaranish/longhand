import { describe, expect, it } from "vitest";
import { countWords } from "@/lib/words";

describe("countWords", () => {
  it("keeps combining marks inside a word", () => {
    expect(countWords("हिन्दी")).toBe(1);
    expect(countWords("café")).toBe(1);
    expect(countWords("cafe\u0301 and cafe")).toBe(3);
  });

  it("keeps existing rules for apostrophes, hyphens and emoji", () => {
    expect(countWords("don't")).toBe(1);
    expect(countWords("well-known")).toBe(1);
    expect(countWords("hi 😀 there")).toBe(2);
    expect(countWords("")).toBe(0);
  });

  it("does not count a stray combining mark as a word", () => {
    expect(countWords(" \u0301 ")).toBe(0);
  });
});
