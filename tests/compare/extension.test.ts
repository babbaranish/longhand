import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CompareMarks, drawComparison, hideMarks, showComparison, startOf } from "@/lib/compare/extension";
import { YJS_FIELD } from "@/lib/types";
import { openLive, settle } from "../editor/live";
import { compare, draft, prose, schema } from "./drafts";

const A = ["The harbour was empty when Ines arrived.", "She waited beside the long wall until dark.", "Nobody came."];
const B = ["The harbour was empty when Marta arrived.", "A dog barked twice, somewhere behind the customs house.", "Nobody came."];

async function open(paragraphs: string[]) {
  const doc = new Y.Doc();
  doc.getXmlFragment(YJS_FIELD).insert(0, paragraphs.map((text) => {
    const block = new Y.XmlElement("paragraph");
    block.insert(0, [new Y.XmlText(text)]);
    return block;
  }));
  const editor = openLive(doc, [CompareMarks]);
  await settle();
  const drawn = () => {
    const plugin = editor.state.plugins.find((one) => (one as unknown as { key: string }).key.startsWith("compare"))!;
    const set = plugin.props.decorations!.call(plugin, editor.state) as ReturnType<typeof drawComparison>;
    return set.find().map(({ from, to }) => editor.state.doc.textBetween(from, to));
  };
  return { doc, editor, drawn };
}

describe("drawing a comparison", () => {
  it("draws removed words on the left and added ones on the right", () => {
    const [left, right] = [draft(...A), draft(...B)];
    const found = compare(left, right);
    const words = (side: "left" | "right") =>
      drawComparison(side === "left" ? left : right, side, found).find()
        .filter((one) => /role/.test(JSON.stringify((one as unknown as { type: { attrs: object } }).type.attrs)))
        .map(({ from, to }) => (side === "left" ? left : right).textBetween(from, to));
    expect(words("left")).toEqual(["Ines", A[1]]);
    expect(words("right")).toEqual(["Marta", B[1]]);
  });

  it("never draws with an element that the editor would read back as formatting", () => {
    const [left, right] = [draft(...A), draft(...B)];
    for (const side of ["left", "right"] as const) {
      const set = JSON.stringify(drawComparison(side === "left" ? left : right, side, compare(left, right)).find());
      expect(set).not.toMatch(/nodeName|style/);
    }
  });

  it("leaves the text, the shared document and the undo history as they were", async () => {
    const [left, right] = [await open(A), await open(B)];
    const before = [left, right].map(({ doc, editor }) => ({ state: Y.encodeStateAsUpdate(doc), node: editor.state.doc, undo: editor.can().undo() }));
    let sent = 0;
    for (const { doc } of [left, right]) doc.on("update", () => sent++);
    const found = compare(left.editor.state.doc, right.editor.state.doc);
    for (const current of [null, found.changes[0]]) {
      showComparison(left.editor, "left", found, { draw: true, current });
      showComparison(right.editor, "right", found, { draw: true, current });
    }
    expect(left.drawn().length).toBeGreaterThan(0);
    hideMarks(left.editor);
    expect(left.drawn()).toEqual([]);
    await settle();
    [left, right].forEach(({ doc, editor }, i) => {
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before[i].state);
      expect(editor.state.doc).toBe(before[i].node);
      expect(editor.can().undo()).toBe(before[i].undo);
    });
    expect(sent).toBe(0);
  });

  it("moves its marks and places with the text until the next comparison, also for edits from another window", async () => {
    const [left, right] = [await open(A), await open(B)];
    const found = compare(left.editor.state.doc, right.editor.state.doc);
    showComparison(left.editor, "left", found, { draw: true, current: null });
    const third = startOf(left.editor, 2)!;
    left.editor.view.dispatch(left.editor.state.tr.insertText("Later. ", 1));
    expect(startOf(left.editor, 2)).toBe(third + 7);
    expect(left.drawn()).toContain("Ines");
    const block = left.doc.getXmlFragment(YJS_FIELD).get(0) as Y.XmlElement;
    (block.get(0) as Y.XmlText).insert(0, "Much ");
    await settle();
    expect(left.editor.state.doc.firstChild!.textContent).toBe(`Much Later. ${A[0]}`);
    expect(startOf(left.editor, 2)).toBe(third + 12);
    expect(left.drawn()).toContain("Ines");
  });

  it("does not draw a comparison of a text that has changed since", async () => {
    const left = await open(A);
    const found = compare(left.editor.state.doc, draft(...B));
    left.editor.view.dispatch(left.editor.state.tr.insertText("X", 1));
    showComparison(left.editor, "left", found, { draw: true, current: null });
    expect(left.drawn()).toEqual([]);
  });

  it("stays inside the document for any pair of drafts", () => {
    for (let seed = 1; seed < 20; seed++) {
      const left = draft(...prose(300, seed), schema.node("sceneBreak"));
      const right = draft(...prose(300, seed).map((text, i) => (i % 2 ? text.replace(/ \w+ /g, " so ") : text)), "");
      const found = compare(left, right);
      for (const [doc, side] of [[left, "left"], [right, "right"]] as const) {
        for (const { from, to } of drawComparison(doc, side, found).find()) {
          expect(from).toBeLessThan(to);
          expect(to).toBeLessThanOrEqual(doc.content.size);
        }
      }
    }
  });
});
