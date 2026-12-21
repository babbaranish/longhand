import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addPlace, fromShared, readPlaces, toShared } from "@/components/workspace/last-place";
import { openLive, settle } from "../editor/live";

const place = (id: string) => ({ id, caret: null, line: null, top: 0 });

describe("the last place in a chapter", () => {
  it("is kept once for each draft, for the 100 that were open last", () => {
    let places = addPlace([], place("first"));
    for (let i = 0; i < 99; i++) places = addPlace(places, place(`${i}`));
    places = addPlace(places, { ...place("first"), top: 7 });
    expect(places).toHaveLength(100);
    places = addPlace(places, place("new"));
    expect(places).toHaveLength(100);
    expect(places.find(({ id }) => id === "first")?.top).toBe(7);
    expect(places.some(({ id }) => id === "0")).toBe(false);
  });

  it("starts from nothing when what is stored is not ours", () => {
    for (const text of [null, "", "{", "7", "{}", '[null, 3, {"id": 4}, {"id": "a"}]']) expect(readPlaces(text)).toEqual([]);
  });

  it("moves along with text that was added in front of it elsewhere, and survives the loss of its paragraph", async () => {
    const doc = new Y.Doc();
    const editor = openLive(doc);
    await settle();
    editor.view.dispatch(editor.state.tr.insertText("One. Two. Three.", 1));
    const saved: unknown = JSON.parse(JSON.stringify(toShared(editor, 6)));

    const later = openLive(doc);
    await settle();
    later.view.dispatch(later.state.tr.insertText("Zero. ", 1));
    expect(fromShared(later, saved)).toBe(12);
    later.commands.splitBlock();
    later.view.dispatch(later.state.tr.delete(0, later.state.doc.firstChild!.nodeSize));
    const at = fromShared(later, saved);
    expect(at === null || (at >= 0 && at <= later.state.doc.content.size)).toBe(true);
    expect(fromShared(later, { tname: "elsewhere" })).toBeNull();
    expect(fromShared(later, "nonsense")).toBeNull();
  });
});
