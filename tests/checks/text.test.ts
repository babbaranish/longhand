import { describe, expect, it } from "vitest";
import { dialogueRanges, splitSentences, syllables, wordsIn } from "@/lib/checks/text";
import { readability } from "@/lib/checks";
import { countWords } from "@/lib/words";

const sentences = (text: string) => splitSentences(text).map(({ start, end }) => text.slice(start, end));

describe("wordsIn", () => {
  it("keeps Hindi words and decomposed accents whole", () => {
    expect(wordsIn("उसने हिन्दी में कहा").map((word) => word.text)).toEqual(["उसने", "हिन्दी", "में", "कहा"]);
    const text = "The cafe\u0301 was shut.";
    const word = wordsIn(text)[1];
    expect(text.slice(word.start, word.end)).toBe("cafe\u0301");
  });

  it("agrees with the app's own word count", () => {
    for (const text of ["उसने हिन्दी में कहा", "Maren’s well-worn cafe\u0301, 3.5 miles on, wasn't shut.", "a \u0301 b"]) {
      expect(wordsIn(text)).toHaveLength(countWords(text));
    }
  });
});

describe("splitSentences", () => {
  it("splits plain sentences and leaves out the space between them", () => {
    expect(sentences("Rain again. She ran! Why?")).toEqual(["Rain again.", "She ran!", "Why?"]);
  });

  it("does not stop at titles and other abbreviations", () => {
    expect(sentences("Mr. Hale waved. Dr. Okafor did not.")).toEqual(["Mr. Hale waved.", "Dr. Okafor did not."]);
    expect(sentences("Bring fruit, e.g. Apples or pears. Not nuts.")).toEqual([
      "Bring fruit, e.g. Apples or pears.",
      "Not nuts.",
    ]);
  });

  it("does not stop at initials, but does stop after the word I", () => {
    expect(sentences("She read J. R. R. Tolkien aloud. He slept.")).toEqual([
      "She read J. R. R. Tolkien aloud.",
      "He slept.",
    ]);
    expect(sentences("It was I. He left.")).toEqual(["It was I.", "He left."]);
  });

  it("keeps a speech and its tag together", () => {
    expect(sentences('"Stop!" she said. He stopped.')).toEqual(['"Stop!" she said.', "He stopped."]);
    expect(sentences("“Where to?” Maren asked. Nobody knew.")).toEqual(["“Where to?” Maren asked.", "Nobody knew."]);
    expect(sentences("“Stop!” He turned.")).toEqual(["“Stop!”", "He turned."]);
  });

  it("reads an ellipsis as a pause before a small letter and an ending before a capital", () => {
    expect(sentences("Well... maybe. He waited... Nothing came.")).toEqual([
      "Well... maybe.",
      "He waited...",
      "Nothing came.",
    ]);
    expect(sentences("Well… maybe. He waited… Nothing came.")).toEqual(["Well… maybe.", "He waited…", "Nothing came."]);
  });

  it("returns nothing for empty text", () => {
    expect(sentences("  ")).toEqual([]);
  });
});

describe("dialogueRanges", () => {
  const spoken = (text: string) => dialogueRanges(text).map(({ start, end }) => text.slice(start, end));

  it("finds speech in curly, straight and single quotes", () => {
    expect(spoken("“Go,” she said. “Now.”")).toEqual(["“Go,”", "“Now.”"]);
    expect(spoken('"Go," she said.')).toEqual(['"Go,"']);
    expect(spoken("‘I can’t go,’ she said, and didn’t.")).toEqual(["‘I can’t go,’"]);
  });

  it("runs to the end when a speech carries on into the next paragraph", () => {
    expect(spoken("He said, “I went home. Then")).toEqual(["“I went home. Then"]);
  });

  it("does not take apostrophes for speech", () => {
    expect(spoken("The boys' coats and Maren's hat weren't there.")).toEqual([]);
  });
});

describe("syllables", () => {
  it.each([
    ["cat", 1], ["the", 1], ["table", 2], ["walked", 1], ["wanted", 2], ["houses", 2], ["goes", 1], ["little", 2],
    ["beautiful", 3], ["quiet", 2], ["whispered", 2], ["lighthouse", 2], ["don’t", 1], ["didn't", 2], ["a", 1],
    ["times", 1], ["inches", 2], ["yesterday", 3], ["1984", 1], ["Maren’s", 2],
  ])("%s has %i", (word, count) => {
    expect(syllables(word)).toBe(count);
  });

  it("is within 5 percent over a run of ordinary prose", () => {
    // Counted by hand: 13 + 16 + 11 + 16 + 16.
    const lines = [
      "She walked along the harbour wall and counted the lamps.", // 1 1 2 1 2 1 1 2 1 1
      "Nobody had ever offered to carry the heavy basket.", // 3 1 2 2 1 2 1 2 2
      "He was tired, and the wind was cold, and he slept.", // 1 1 1 1 1 1 1 1 1 1 1
      "The tall man looked at his boots for a moment before he answered.", // 1 1 1 1 1 1 1 1 1 2 2 1 2
      "Outside, the garden was quiet except for a blackbird singing.", // 2 1 2 1 2 2 1 1 2 2
    ];
    const total = lines.flatMap((line) => line.replace(/[.,]/g, "").split(" ")).reduce((n, word) => n + syllables(word), 0);
    expect(Math.abs(total - 72) / 72).toBeLessThan(0.05);
  });
});

describe("readability", () => {
  it("scores short plain prose as easy", () => {
    const result = readability("The cat sat on the mat. The dog ran to the door. It was late.");
    expect(result.score).toBeGreaterThan(90);
    expect(result.label).toBe("Very easy to read");
    expect(result.averageSentence).toBeCloseTo(5, 0);
  });

  it("scores long Latinate prose as hard", () => {
    const result = readability(
      "The administrative reorganisation necessitated considerable interdepartmental communication, notwithstanding institutional reluctance concerning accountability.",
    );
    expect(result.score).toBe(0);
    expect(result.label).toBe("Very demanding to read");
  });

  it("adds up across paragraphs and copes with no words", () => {
    expect(readability("One two three.\n\nOne two three four five.").averageSentence).toBe(4);
    expect(readability("\n\n* * *")).toEqual({ score: 0, label: "", averageSentence: 0 });
  });
});
