import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkText, ruleName } from "@/lib/checks";
import { createHarper } from "@/lib/checks/harper";

// Node has no Worker, so the real grammar engine answers directly here.
const asked: string[] = [];
let engine: ReturnType<typeof createHarper>;
vi.mock("@/lib/checks/client", () => ({
  harperCheck: async (text: string) => {
    asked.push(text);
    return (await (engine ??= createHarper()))(text);
  },
}));

const NONE = { dictionary: [], ignoredRules: [] };
beforeEach(() => void (asked.length = 0));

describe("checkText", () => {
  it("returns findings from both checkers in reading order, placed in the whole text", async () => {
    const text = "The the lantern swung.\n\nShe recieved it. The lantern fell.";
    const found = await checkText(text, NONE);
    expect(found.map((f) => [ruleName(f.rule), f.excerpt])).toEqual([
      ["Repeated word", "The the"],
      ["Spelling", "recieved"],
      ["Word used again nearby", "lantern"],
    ]);
    for (const f of found) expect(text.slice(f.start, f.end)).toBe(f.excerpt);
  });

  it("gives every finding its own id, which an edit elsewhere does not change", async () => {
    const before = await checkText("A vhaer. A vhaer. A vhaer.", NONE);
    expect(new Set(before.map((f) => f.id)).size).toBe(before.length);
    const after = await checkText("Rain.\n\nA vhaer. A vhaer. A vhaer.", NONE);
    expect(after.map((f) => f.id)).toEqual(before.map((f) => f.id));
  });

  it("knows dictionary words in any case, with either apostrophe and as possessives", async () => {
    const text = "Vhaeriel fell. VHAERIEL’s edge. Vhaeriel's edge. The vhaeriel sang. Vhaerial broke.";
    const found = await checkText(text, { ...NONE, dictionary: ["Vhaeriel"] });
    expect(found.filter((f) => f.kind === "spelling").map((f) => f.excerpt)).toEqual(["Vhaerial"]);
  });

  it("leaves out rules that are turned off", async () => {
    const text = "The the lantern. She recieved it.";
    const found = await checkText(text, { ...NONE, ignoredRules: ["RepeatedWord"] });
    expect(found.map((f) => f.excerpt)).toEqual(["recieved"]);
  });

  it("sends only changed paragraphs to the grammar engine", async () => {
    const rest = ["One quiet morning.", "", "* * *", "Two quiet evenings."];
    await checkText([...rest, "Three nights."].join("\n\n"), NONE);
    expect(asked).toEqual(["One quiet morning.", "Two quiet evenings.", "Three nights."]);
    await checkText([...rest, "Three long nights."].join("\n\n"), NONE);
    expect(asked.slice(3)).toEqual(["Three long nights."]);
  });
});
