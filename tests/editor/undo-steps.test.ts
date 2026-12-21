import type { Editor } from "@tiptap/core";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { openLive, settle } from "./live";

let editor: Editor;
let clock: number;
beforeEach(async () => {
  editor = openLive(new Y.Doc());
  await settle();
  clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

function wait(ms: number) {
  clock += ms;
  // Yjs took its own hold of the clock before the test could.
  yUndoPluginKey.getState(editor.state)!.undoManager.lastChange -= ms;
}

/** One key at a time, `pause` ms apart. */
function type(text: string, { pause = 10, composition }: { pause?: number; composition?: number } = {}) {
  for (const key of text) {
    wait(pause);
    const tr = editor.state.tr.insertText(key);
    editor.view.dispatch(composition ? tr.setMeta("composition", composition) : tr);
  }
}
const lines = () => editor.getText({ blockSeparator: "|" });
/** The text after each undo, until there is nothing left to undo. */
function undone() {
  const seen: string[] = [];
  while (editor.can().undo()) {
    editor.commands.undo();
    seen.push(lines());
  }
  return seen;
}

describe("undo steps", () => {
  it("start at a new sentence and a new paragraph", () => {
    type("It rained. “Go!” she said");
    editor.commands.splitBlock();
    type("He went");
    expect(undone()).toEqual(["It rained. “Go!” she said", "It rained. “Go!” ", "It rained. ", ""]);
  });

  it("start every few seconds of steady typing, between two words", () => {
    type("one two three four five six seven eight nine ten", { pause: 200 });
    const steps = undone();
    expect(steps).toEqual(["one two three four five six seven eight ", "one two three four ", ""]);
  });

  it("start in the middle of what has no spaces, but never inside a character", () => {
    type("नि".repeat(40), { pause: 200 });
    const steps = undone();
    expect(steps.length).toBeGreaterThan(1);
    for (const text of steps) expect(text.length % 2).toBe(0);
  });

  it("do not split an accent from its letter after a pause", () => {
    type("cafe");
    wait(2_000);
    type("\u0301");
    expect(undone()).toEqual([""]);
  });

  it("do not split a word that is being composed, however long it takes", () => {
    type("a ");
    wait(1_000);
    type("nihongo", { pause: 1_500, composition: 7 });
    wait(1_000);
    type("desu", { pause: 1_500, composition: 8 });
    expect(undone()).toEqual(["a nihongo", "a ", ""]);
  });

  it("bring back everything with redo", () => {
    type("One. Two.");
    undone();
    while (editor.can().redo()) editor.commands.redo();
    expect(lines()).toBe("One. Two.");
  });
});
