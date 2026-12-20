import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { SearchHighlight } from "@/lib/editor/search-highlight";

const query = (text: string) => ({ query: text, matchCase: false, wholeWord: false });
function open(...paragraphs: string[]) {
  const editor = new Editor({
    element: null,
    extensions: [...manuscriptExtensions(), SearchHighlight],
    content: { type: "doc", content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) },
  });
  // Without an element Tiptap leaves the plugins out.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  return editor;
}
const counter = (editor: Editor) => ({ ...editor.storage.searchHighlight });

describe("SearchHighlight", () => {
  it("counts matches, steps through them and wraps around", () => {
    const editor = open("The cat sat.", "A cat, a Cat.");
    editor.commands.setSearch(query("cat"));
    expect(counter(editor)).toEqual({ count: 3, index: 0 });
    editor.commands.nextMatch();
    editor.commands.nextMatch();
    expect(counter(editor).index).toBe(2);
    editor.commands.nextMatch();
    expect(counter(editor).index).toBe(0);
    editor.commands.previousMatch();
    expect(counter(editor).index).toBe(2);
    editor.commands.setSearch(null);
    expect(counter(editor)).toEqual({ count: 0, index: -1 });
  });

  it("has fresh counts when the transaction event fires", () => {
    const editor = open("cat cat");
    const seen: number[] = [];
    editor.on("transaction", () => seen.push(editor.storage.searchHighlight.count));
    editor.commands.setSearch(query("cat"));
    editor.view.dispatch(editor.state.tr.insertText("cat ", 1));
    expect(seen).toEqual([2, 3]);
  });

  it("keeps its place while the text around it changes", () => {
    const editor = open("cat one", "cat two");
    editor.commands.setSearch(query("cat"));
    editor.commands.nextMatch();
    editor.view.dispatch(editor.state.tr.insertText("A cat. ", 1));
    expect(counter(editor)).toEqual({ count: 3, index: 2 });
  });

  it("replaces the current match, moves on, and does not match its own replacement", () => {
    const editor = open("cat and cat");
    editor.commands.setSearch(query("cat"));
    editor.commands.replaceCurrent("cats");
    expect(editor.getText()).toBe("cats and cat");
    expect(counter(editor)).toEqual({ count: 2, index: 1 });
    editor.commands.replaceCurrent("");
    expect(editor.getText()).toBe("cats and ");
    expect(counter(editor)).toEqual({ count: 1, index: 0 });
  });

  it("keeps an emptied paragraph in place", () => {
    const editor = open("cat", "dog");
    editor.commands.setSearch(query("cat"));
    editor.commands.replaceCurrent("");
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.commands.replaceCurrent("x")).toBe(false);
  });

  it("finds text that crosses bold and italic, but not a line break", () => {
    const editor = open("x");
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [
      { type: "text", text: "ca" }, { type: "text", text: "t", marks: [{ type: "bold" }] },
      { type: "hardBreak" }, { type: "text", text: "cat" },
    ] }] });
    editor.commands.setSearch(query("cat"));
    expect(counter(editor).count).toBe(2);
    editor.commands.nextMatch();
    expect(editor.state.selection.from).toBe(8);
  });
});
