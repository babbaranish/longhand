import { describe, expect, it, vi } from "vitest";
import type { Node } from "@tiptap/pm/model";
import { type Comparison, inSlices, compareDocs } from "@/lib/compare/diff";
import { edits } from "@/lib/compare/words";
import { compare, draft, p, prose, schema } from "./drafts";

const RAIN = "It had rained since morning, and the gutters along Harbour Street ran brown with leaves.";
const LETTER = "Ines read the letter twice, folded it, and put it back under the lamp where she had found it.";
const CAPTAIN = "“You are late,” said the captain, who had never once in his life been early for anything.";
const DOOR = "Behind the kitchen door hung three coats, and none of them belonged to anyone still living there.";

const textOf = (node: Node) => node.textContent;
/** Each row as "left | right", with the words that differ in brackets. */
function show({ rows, left, right }: Comparison) {
  const side = (index: number | null, blocks: Comparison["left"], ranges: { from: number; to: number }[] | undefined) => {
    if (index === null) return "";
    const text = blocks[index].node.textBetween(0, blocks[index].node.content.size, undefined, "\n");
    return [...(ranges ?? [])].reverse().reduce((out, { from, to }) => `${out.slice(0, from)}[${out.slice(from, to)}]${out.slice(to)}`, text);
  };
  return rows.map((row) => `${side(row.left, left, row.words?.left)} | ${side(row.right, right, row.words?.right)}`);
}
const kinds = (found: Comparison) => found.changes.map(({ kind }) => kind);

describe("comparing two drafts", () => {
  it("finds nothing in identical drafts, also when only a comment differs", () => {
    expect(compare(draft(RAIN, "", LETTER), draft(RAIN, "", LETTER)).changes).toEqual([]);
    const commented = schema.node("paragraph", null, [
      schema.text(RAIN.slice(0, 6)),
      schema.text(RAIN.slice(6, 12), [schema.marks.comment.create({ id: "c" })]),
      schema.text(RAIN.slice(12)),
    ]);
    expect(compare(draft(RAIN), draft(commented)).changes).toEqual([]);
  });

  it("marks the words that changed inside a paragraph", () => {
    const found = compare(draft(RAIN, LETTER), draft(RAIN, LETTER.replace("twice", "three times").replace("lamp", "clock")));
    expect(show(found)[1]).toBe(
      `${LETTER.replace("twice", "[twice]").replace("lamp", "[lamp]")} | ${LETTER.replace("twice", "[three times]").replace("lamp", "[clock]")}`,
    );
    expect(kinds(found)).toEqual(["changed"]);
  });

  it("marks a word added in the middle on one side only, and leaves the punctuation alone", () => {
    const found = compare(draft("She opened the door, slowly."), draft("She opened the heavy door, slowly."));
    expect(show(found)).toEqual(["She opened the door, slowly. | She opened the [heavy] door, slowly."]);
  });

  it("joins changes that only a small word keeps apart", () => {
    const found = compare(draft(`${RAIN} She walked to town.`), draft(`${RAIN} She drove to work.`));
    expect(show(found)[0]).toBe(`${RAIN} She [walked to town]. | ${RAIN} She [drove to work].`);
  });

  it("finds added and removed paragraphs between ones that stayed", () => {
    const found = compare(draft(RAIN, LETTER, DOOR), draft(RAIN, DOOR, CAPTAIN));
    expect(show(found)).toEqual([`${RAIN} | ${RAIN}`, `${LETTER} | `, `${DOOR} | ${DOOR}`, ` | ${CAPTAIN}`]);
    expect(found.changes).toEqual([{ kind: "removed", left: 1, right: null }, { kind: "added", left: null, right: 2 }]);
  });

  it("pairs a rewritten paragraph with its other version and not with its neighbour", () => {
    const later = LETTER.replace("twice, folded it,", "again, slowly this time,");
    const found = compare(draft(LETTER, DOOR), draft(CAPTAIN, later, DOOR));
    expect(found.rows.map(({ left, right }) => [left, right])).toEqual([[null, 0], [0, 1], [1, 2]]);
  });

  it("does not pair unrelated paragraphs, and counts them as one step", () => {
    const found = compare(draft(RAIN, LETTER), draft(RAIN, CAPTAIN));
    expect(found.changes).toEqual([{ kind: "replaced", left: 1, right: 1 }]);
    expect(show(found).slice(1)).toEqual([`${LETTER} | `, ` | ${CAPTAIN}`]);
  });

  it("shows a moved paragraph as removed there and added here", () => {
    const found = compare(draft(LETTER, RAIN, CAPTAIN, DOOR), draft(RAIN, CAPTAIN, DOOR, LETTER));
    expect(kinds(found)).toEqual(["removed", "added"]);
    expect(found.rows.filter(({ left, right }) => left !== null && right !== null)).toHaveLength(3);
  });

  it("keeps short lines of dialogue in place among equal ones", () => {
    const found = compare(draft("“Yes.”", "“No.”", "“Yes.”", RAIN), draft("“Yes.”", "“No.”", "“Why?”", "“Yes.”", RAIN));
    expect(show(found)[2]).toBe(" | “Why?”");
    expect(kinds(found)).toEqual(["added"]);
  });

  it("notices formatting, headings, images, scene breaks, lists and spaces", () => {
    const bold = schema.node("paragraph", null, [schema.text("She was "), schema.text("very", [schema.marks.bold.create()]), schema.text(" sure of it.")]);
    expect(show(compare(draft("She was very sure of it."), draft(bold)))).toEqual(["She was [very] sure of it. | She was [very] sure of it."]);

    const heading = schema.node("heading", { level: 2 }, [schema.text("The long night")]);
    expect(kinds(compare(draft("The long night"), draft(heading)))).toEqual(["changed"]);
    expect(kinds(compare(draft(RAIN, DOOR), draft(RAIN, schema.node("sceneBreak"), DOOR)))).toEqual(["added"]);

    const image = (digit: string) => schema.node("image", { assetId: `${digit.repeat(8)}-1111-4111-8111-111111111111`, alt: "" });
    expect(kinds(compare(draft(RAIN, image("1")), draft(RAIN, image("2"))))).toEqual(["replaced"]);

    const list = schema.node("bulletList", null, [schema.node("listItem", null, [p(RAIN)]), schema.node("listItem", null, [p(DOOR)])]);
    const found = compare(draft(list), draft(RAIN, DOOR));
    expect(kinds(found)).toEqual(["changed", "changed"]);
    expect(textOf(found.left[1].node)).toBe(DOOR);

    expect(kinds(compare(draft("Two  spaces here."), draft("Two spaces here.")))).toEqual(["changed"]);
  });

  it("copes with an empty draft", () => {
    expect(kinds(compare(draft(""), draft("")))).toEqual([]);
    expect(kinds(compare(draft(""), draft(RAIN, LETTER)))).toEqual(["replaced"]);
  });

  it("shows paragraphs as replaced once it runs late, and still accounts for all of them", () => {
    const before = prose(2000, 1);
    const found = compare(draft(...before), draft(...before.map((text) => `${text} Again.`)), () => true);
    expect(kinds(found)).toEqual(["replaced"]);
    expect(found.rows).toHaveLength(before.length * 2);
  });
});

describe("the shortest way from one list to the other", () => {
  it("always leads to the other list, and is as short as it can be", () => {
    let seed = 5;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    for (let round = 0; round < 400; round++) {
      const list = () => Array.from({ length: random(14) }, () => "abcd"[random(4)]);
      const [a, b] = [list(), list()];
      const found = edits(a, b)!;
      const built: string[] = [];
      let at = 0;
      let steps = 0;
      for (const [fromA, toA, fromB, toB] of found) {
        built.push(...a.slice(at, fromA), ...b.slice(fromB, toB));
        at = toA;
        steps += toA - fromA + toB - fromB;
      }
      expect([...built, ...a.slice(at)]).toEqual(b);
      const common = a.map(() => new Array<number>(b.length).fill(0));
      a.forEach((x, i) => b.forEach((y, j) => {
        common[i][j] = x === y ? (common[i - 1]?.[j - 1] ?? 0) + 1 : Math.max(common[i - 1]?.[j] ?? 0, common[i][j - 1] ?? 0);
      }));
      expect(steps).toBe(a.length + b.length - 2 * (common.at(-1)?.at(-1) ?? 0));
    }
  });

  it("gives up on a text that is too different", () => {
    const words = (name: string) => Array.from({ length: 50 }, (_, i) => name + i);
    expect(edits(words("a"), words("b"), 20)).toBeNull();
  });
});

describe("speed", () => {
  const before = prose(20_000, 1);
  const edited = before.flatMap((text, i) =>
    i % 17 === 0 ? [] : i % 11 === 0 ? [text, `${prose(20, i + 50)[0]} Something new.`] : i % 3 === 0 ? [text.replace(/ (\w+) /, " suddenly $1 ")] : [text],
  );
  it.each([
    ["edited throughout", draft(...before), draft(...edited)],
    ["with every paragraph changed", draft(...before), draft(...before.map((text) => `Then ${text}`))],
    ["about something else", draft(...before), draft(...prose(20_000, 9))],
  ])("compares two drafts of 20,000 words %s in slices, in well under a second", async (name, left, right) => {
    let longest = 0;
    let last = 0;
    const job = compareDocs(left, right);
    const timed = (function* () {
      for (;;) {
        last = performance.now();
        const step = job.next();
        longest = Math.max(longest, performance.now() - last);
        if (step.done) return step.value;
        yield;
      }
    })();
    const start = performance.now();
    await new Promise((done) => inSlices(timed, done));
    const total = performance.now() - start;
    if (process.env.SHOW_SPEED) console.log(`${name}: ${Math.round(total)} ms, longest step ${longest.toFixed(1)} ms`);
    expect(total).toBeLessThan(1000);
    expect(longest).toBeLessThan(100);
  });

  it("compares again only what typing touched", () => {
    const left = draft(...before);
    let right = draft(...edited);
    compare(left, right);
    right = right.copy(right.content.replaceChild(40, p("A new thought.")));
    const start = performance.now();
    compare(left, right);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("can be stopped", async () => {
    const done = vi.fn();
    inSlices(compareDocs(draft(RAIN), draft(LETTER)), done)();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(done).not.toHaveBeenCalled();
  });
});
