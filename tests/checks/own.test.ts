import { describe, expect, it } from "vitest";
import { readability } from "@/lib/checks";
import { ownFindings } from "@/lib/checks/own";
import { DIALECT_PAGE, FICTION_PAGE } from "./fiction";

const check = (...paragraphs: string[]) =>
  ownFindings(paragraphs).flatMap((found, index) => found.map((f) => ({ ...f, paragraph: index })));
const excerpts = (...paragraphs: string[]) => check(...paragraphs).map((f) => f.excerpt);

describe("the same word twice in a row", () => {
  it("finds it and offers the single word", () => {
    const [found] = check("He opened the the door.");
    expect(found).toMatchObject({ kind: "repetition", rule: "RepeatedWord", start: 10, end: 17, excerpt: "the the" });
    expect(found.suggestions).toEqual(["the"]);
  });

  it("ignores case, crosses a line break, and reports a longer run once", () => {
    expect(excerpts("The the door")).toEqual(["The the"]);
    expect(excerpts("shut the\nthe door")).toEqual(["the\nthe"]);
    expect(excerpts("shut the the the door")).toEqual(["the the the"]);
  });

  it("offers no replacement across a line break, because that would remove the break", () => {
    const [found] = check("shut the\nthe door");
    expect(found).toMatchObject({ rule: "RepeatedWord", suggestions: [] });
  });

  it("leaves pairs that English allows", () => {
    expect(excerpts("She had had enough, and knew that that man had told you you could give her her coat.")).toEqual([]);
  });

  it("leaves deliberate repetition, with or without commas in speech", () => {
    expect(excerpts("“No, no,” he said. “No no no. Never, never.”")).toEqual([]);
    expect(excerpts("It was a long, long road, and slowly, slowly they walked it, shoulder to shoulder.")).toEqual([]);
  });

  it("still finds a slip inside speech", () => {
    expect(excerpts("“Give me the the lamp,” she said.")).toEqual(["the the"]);
  });

  it("leaves doubled names", () => {
    expect(excerpts("He did ten years in Sing Sing.")).toEqual([]);
  });
});

describe("an uncommon word again nearby", () => {
  const filler = (n: number) => Array.from({ length: n }, () => "And").join(". ");

  it("points at the second one", () => {
    const text = "The lantern swung above the table. She reached for the lantern.";
    const [found, ...rest] = check(text);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ kind: "repetition", rule: "NearbyRepeat", excerpt: "lantern", suggestions: [] });
    expect(found.start).toBe(text.lastIndexOf("lantern"));
  });

  it("stops looking after about 40 words", () => {
    expect(excerpts(`The lantern. ${filler(38)}. The lantern.`)).toEqual(["lantern"]);
    expect(excerpts(`The lantern. ${filler(45)}. The lantern.`)).toEqual([]);
  });

  it("mentions a cluster once, not every time", () => {
    expect(excerpts("A lantern swung. The lantern fell. He took the lantern and the lantern went out.")).toEqual(["lantern"]);
  });

  it("looks at the paragraphs before", () => {
    const found = check("The lantern swung.", "Nobody moved.", "Then the lantern went out.");
    expect(found.map((f) => [f.paragraph, f.excerpt])).toEqual([[2, "lantern"]]);
  });

  it("ignores common words and their endings", () => {
    expect(excerpts("She looked at the door and walked. He was looking at the door, walking slowly, and looked away.")).toEqual([]);
  });

  it("treats the endings of short and irregular words the same way", () => {
    expect(excerpts("“Yes,” she said. “No,” he said. He was running, and the dogs were running, carried by it, the dogs carried on.")).toEqual([]);
    expect(excerpts("Who’d live here? Who’d choose it, if they’re sane, and they’re not?")).toEqual([]);
  });

  it("ignores names, even where they start a sentence", () => {
    expect(excerpts("Tobias sat. Tobias coughed. Nobody looked at Tobias’s coat or at old Tobias.")).toEqual([]);
  });

  it("matches a word with its possessive", () => {
    expect(excerpts("The ferry came in. It was the ferry’s last night.")).toEqual(["ferry’s"]);
  });
});

describe("long sentences", () => {
  const run = (n: number) => `${Array.from({ length: n }, (_, i) => (i % 2 ? "and" : i ? "so" : "So")).join(" ")}.`;

  it("mentions a sentence over 40 words", () => {
    expect(check(run(40))).toEqual([]);
    const [found] = check(`Rain. ${run(41)}`);
    expect(found).toMatchObject({ kind: "long_sentence", rule: "LongSentence", start: 6, suggestions: [] });
    expect(found.message).toContain("41 words");
  });

  it("gives people more room when they talk", () => {
    expect(check(`“${run(55)}”`)).toEqual([]);
    expect(check(`“${run(61)}”`)).toHaveLength(1);
  });
});

it("never scolds or uses an em dash", () => {
  const all = check("The the lantern went out. A lantern.", `${"so and ".repeat(25)}so.`);
  expect(all).toHaveLength(3);
  for (const { message } of all) expect(message).not.toMatch(/\u2014|!|wrong|error|mistake|must|should/i);
});

it("checks a 10,000 word chapter in well under a second", () => {
  const nouns = ["lantern", "harbour", "orchard", "ferry", "kettle", "ladder", "pigeon", "curtain", "violin", "gravel"];
  const paragraph = (i: number) =>
    Array.from({ length: 10 }, (_, j) => {
      const noun = nouns[(i * 7 + j * 3) % 10];
      return j % 3
        ? `She carried the ${noun}${i} past the wall, and nobody at all said a word about the ${noun}.`
        : `“Mr. Hale, wait… is that your ${noun}?” asked Maren, who had counted ${i} of them.`;
    }).join(" ");
  const paragraphs = Array.from({ length: 64 }, (_, i) => paragraph(i));
  expect(paragraphs.join(" ").split(" ").length).toBeGreaterThan(10_000);
  ownFindings(["Warm up."]);
  const from = performance.now();
  ownFindings(paragraphs);
  readability(paragraphs.join("\n\n"));
  const first = performance.now() - from;
  expect(first).toBeLessThan(800);

  // The best of five, because a busy computer can slow any one of them.
  const again = [1, 2, 3, 4, 5].map((n) => {
    const start = performance.now();
    ownFindings(paragraphs.with(30, `${paragraphs[30]} One more line, number ${n}.`));
    return performance.now() - start;
  });
  expect(Math.min(...again)).toBeLessThan(first / 2);
});

it("raises few questions on two pages of fiction", () => {
  const found = [FICTION_PAGE, DIALECT_PAGE].flatMap((page) => ownFindings(page.split("\n\n")).flat());
  expect(found.map(({ rule, excerpt }) => `${rule}: ${excerpt.slice(0, 12)}`)).toEqual([
    "NearbyRepeat: ridiculous",
    "NearbyRepeat: painted",
    "LongSentence: Green, which",
  ]);
});
