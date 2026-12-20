import { type Editor, Extension } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { checksPlugin, checksState } from "@/lib/checks/extension";
import { readComments } from "@/lib/comments/comments";
import {
  cancelDraft, canComment, commentsState, CommentTools, deleteComment, finishDraft, leaveComments, setDraftText,
  selectCommentAtCaret, startComment,
} from "@/lib/comments/extension";
import { SearchHighlight } from "@/lib/editor/search-highlight";
import { YJS_FIELD } from "@/lib/types";
import { openLive, select, settle } from "../editor/live";

let doc: Y.Doc;
let editor: Editor;

async function open(...paragraphs: string[]) {
  doc = new Y.Doc();
  doc.getXmlFragment(YJS_FIELD).insert(0, paragraphs.map((text) => {
    const block = new Y.XmlElement("paragraph");
    if (text) block.insert(0, [new Y.XmlText(text)]);
    return block;
  }));
  editor = openLive(doc, [CommentTools, SearchHighlight]);
  await settle();
}
async function comment(from: number, to: number, text: string) {
  select(editor, from, to);
  expect(startComment(editor)).toBe(true);
  setDraftText(editor, text);
  const id = finishDraft(editor)!;
  await settle();
  return id;
}
const undo = () => yUndoPluginKey.getState(editor.state)!.undoManager.undo();
const redo = () => yUndoPluginKey.getState(editor.state)!.undoManager.redo();
/** Highlighted words by comment, as the text holds them. */
function marked() {
  const out: Record<string, string> = {};
  editor.state.doc.descendants((node) => {
    for (const mark of node.marks) if (mark.type.name === "comment") out[mark.attrs.id] = (out[mark.attrs.id] ?? "") + node.text;
  });
  return out;
}
const shown = () => commentsState(editor.state)!.decorations.find().map(({ from, to }) => editor.state.doc.textBetween(from, to, " "));
/** What ProseMirror does with a slice from the clipboard. */
function paste(slice: Slice) {
  let next = slice;
  const view = { state: editor.state, dragging: null };
  for (const plugin of editor.state.plugins) next = plugin.props.transformPasted?.call(plugin, next, view as never, false) ?? next;
  editor.view.dispatch(editor.state.tr.replaceSelection(next));
}

beforeEach(() => open("The ferry came in late.", "Nobody waved."));

describe("adding a comment", () => {
  it("needs selected words", () => {
    select(editor, 5);
    expect(canComment(editor.state)).toBe(false);
    expect(startComment(editor)).toBe(false);
    select(editor, 4, 5);
    expect(canComment(editor.state)).toBe(false);
    select(editor, 5, 10);
    expect(canComment(editor.state)).toBe(true);
  });

  it("shows the highlight at once and stores nothing until it is saved", async () => {
    const before = Y.encodeStateAsUpdate(doc);
    select(editor, 5, 10);
    startComment(editor);
    expect(shown()).toEqual(["ferry"]);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    cancelDraft(editor);
    expect(shown()).toEqual([]);
    startComment(editor);
    setDraftText(editor, "  \n ");
    expect(finishDraft(editor)).toBeNull();
    expect(shown()).toEqual([]);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });

  it("stores the words, the quote and the highlight, over several paragraphs too", async () => {
    const id = await comment(19, 32, " Check the tide.\r\n ");
    expect(marked()).toEqual({ [id]: "late.Nobody" });
    expect(readComments(doc).get(id)).toMatchObject({ text: "Check the tide.", quote: "late. Nobody", resolvedAt: null });
    expect(editor.getText()).not.toContain("tide");
  });

  it("follows its words while the comment is being written, also when another window changes the text", async () => {
    select(editor, 5, 10);
    startComment(editor);
    setDraftText(editor, "Which one?");
    editor.view.dispatch(editor.state.tr.insertText("Then ", 1));
    expect(shown()).toEqual(["ferry"]);

    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const block = new Y.XmlElement("paragraph");
    block.insert(0, [new Y.XmlText("Earlier.")]);
    other.getXmlFragment(YJS_FIELD).insert(0, [block]);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), "other window");
    expect(editor.getText()).toContain("Earlier.");
    expect(shown()).toEqual(["ferry"]);
    const id = finishDraft(editor)!;
    expect(marked()).toEqual({ [id]: "ferry" });
  });

  it("is kept when its words are deleted before it is saved", async () => {
    select(editor, 5, 10);
    startComment(editor);
    setDraftText(editor, "Which one?");
    editor.view.dispatch(editor.state.tr.delete(4, 11));
    const id = finishDraft(editor)!;
    expect(marked()).toEqual({});
    expect(readComments(doc).get(id)).toMatchObject({ text: "Which one?", quote: "ferry" });
  });

  it("is stored when the writer leaves without saving, unless it is empty", async () => {
    const before = Y.encodeStateAsUpdate(doc);
    select(editor, 5, 10);
    startComment(editor);
    leaveComments(editor);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    startComment(editor);
    setDraftText(editor, "Half written");
    leaveComments(editor);
    expect([...readComments(doc).values()]).toMatchObject([{ text: "Half written", quote: "ferry" }]);
    expect(Object.values(marked())).toEqual(["ferry"]);
  });

  it("cannot be added while the chapter is read-only", () => {
    select(editor, 5, 10);
    startComment(editor);
    setDraftText(editor, "Which one?");
    Object.defineProperty(editor, "isEditable", { value: false, configurable: true });
    expect(finishDraft(editor)).toBeNull();
    expect(commentsState(editor.state)?.draft?.text).toBe("Which one?");
    cancelDraft(editor);
    expect(startComment(editor)).toBe(false);
    expect(readComments(doc).size).toBe(0);
  });

  it("allows comments to overlap", async () => {
    const a = await comment(1, 10, "A");
    const b = await comment(5, 15, "B");
    expect(marked()).toEqual({ [a]: "The ferry", [b]: "ferry came" });
    const reread = openLive(doc, [CommentTools]);
    await settle();
    expect(reread.getJSON()).toEqual(editor.getJSON());
  });
});

describe("undo", () => {
  it("takes back the highlight and the comment together, and redo brings back both", async () => {
    editor.view.dispatch(editor.state.tr.insertText("Now t", 1, 2));
    const id = await comment(10, 15, "Which one?");
    editor.view.dispatch(editor.state.tr.insertText("!", editor.state.doc.content.size - 1));
    undo();
    await settle();
    expect(marked()[id]).toBeDefined();
    expect(readComments(doc).has(id)).toBe(true);
    undo();
    await settle();
    expect(marked()).toEqual({});
    expect(readComments(doc).size).toBe(0);
    expect(shown()).toEqual([]);
    expect(editor.getText()).toContain("Now the");
    redo();
    await settle();
    expect(marked()[id]).toBeDefined();
    expect(readComments(doc).get(id)?.text).toBe("Which one?");
    expect(shown()).toHaveLength(1);
  });

  it("brings a deleted comment back with its highlight", async () => {
    const id = await comment(5, 10, "Which one?");
    deleteComment(editor, id);
    await settle();
    expect(readComments(doc).size).toBe(0);
    expect(shown()).toEqual([]);
    undo();
    await settle();
    expect(readComments(doc).get(id)?.text).toBe("Which one?");
    expect(shown()).toEqual(["ferry"]);
  });

  it("offers the same without undoing what was typed since", async () => {
    const id = await comment(5, 10, "Which one?");
    const putBack = deleteComment(editor, id);
    editor.view.dispatch(editor.state.tr.insertText("Then ", 1));
    putBack();
    await settle();
    expect(shown()).toEqual(["ferry"]);
    expect(readComments(doc).get(id)?.text).toBe("Which one?");
    expect(editor.getText()).toContain("Then The ferry");
  });
});

describe("moving and copying", () => {
  it("does not give a copy the same comment", async () => {
    const id = await comment(5, 10, "Which one?");
    const slice = editor.state.doc.slice(1, 14);
    select(editor, editor.state.doc.content.size - 1);
    paste(slice);
    expect(editor.getText()).toContain("waved.The ferry cam");
    expect(marked()).toEqual({ [id]: "ferry" });
  });

  it("keeps the comment on words that were cut and pasted", async () => {
    const id = await comment(5, 10, "Which one?");
    const slice = editor.state.doc.slice(1, 14);
    editor.view.dispatch(editor.state.tr.delete(1, 14));
    expect(marked()).toEqual({});
    select(editor, editor.state.doc.content.size - 1);
    paste(slice);
    paste(slice);
    expect(marked()).toEqual({ [id]: "ferry" });
    await settle();
    expect(shown()).toEqual(["ferry"]);
  });

  it("keeps it when the words are pasted over themselves", async () => {
    const id = await comment(5, 10, "Which one?");
    select(editor, 1, 14);
    paste(editor.state.doc.slice(1, 14));
    expect(marked()).toEqual({ [id]: "ferry" });
  });

  it("tells dragging words elsewhere from dragging a copy of them", async () => {
    const id = await comment(5, 10, "Which one?");
    const slice = editor.state.doc.slice(5, 10);
    const drop = (event: object) => {
      let next = slice;
      const view = { state: editor.state, dragging: { slice, move: true } };
      const { props } = editor.state.plugins.find((plugin) => plugin.getState(editor.state) === commentsState(editor.state))!;
      (props.handleDOMEvents!.drop as (...args: unknown[]) => unknown)(view, event);
      next = (props.transformPasted as (...args: unknown[]) => Slice)(next, view, false);
      return next.content.firstChild!.marks.map((mark) => mark.attrs.id);
    };
    select(editor, 5, 10);
    expect(drop({ altKey: false, ctrlKey: false })).toEqual([id]);
    expect(drop({ altKey: true, ctrlKey: false })).toEqual([]);
  });

  it("drops the mark of a comment this chapter does not have", () => {
    const mark = editor.schema.marks.comment.create({ id: "00000000-0000-4000-8000-000000000001" });
    paste(new Slice(Fragment.from(editor.schema.text("foreign", [mark])), 0, 0));
    expect(editor.getText()).toContain("foreign");
    expect(marked()).toEqual({});
  });
});

describe("search and replace", () => {
  it("keeps the highlight when all or part of its words are replaced", async () => {
    const id = await comment(5, 10, "Which one?");
    const replace = (query: string, text: string) => {
      editor.commands.setSearch({ query, matchCase: false, wholeWord: false });
      editor.commands.replaceCurrent(text);
    };
    replace("ferry", "boat");
    expect(marked()).toEqual({ [id]: "boat" });
    replace("the boat", "A ship");
    expect(marked()).toEqual({ [id]: "A ship" });
  });
});

describe("typing", () => {
  it("next to a highlight stays outside it, and inside it belongs to it", async () => {
    const id = await comment(5, 10, "Which one?");
    editor.view.dispatch(editor.state.tr.insertText("s", 10));
    expect(marked()).toEqual({ [id]: "ferry" });
    editor.view.dispatch(editor.state.tr.insertText("r", 7));
    expect(marked()).toEqual({ [id]: "ferrry" });
  });
});

describe("asking for the comment at the caret", () => {
  it("makes it the active one, the shortest where they overlap", async () => {
    const long = await comment(1, 16, "Long");
    const short = await comment(5, 10, "Short");
    select(editor, 7);
    expect(selectCommentAtCaret(editor)).toBe(true);
    expect(commentsState(editor.state)?.activeId).toBe(short);
    select(editor, 13);
    expect(selectCommentAtCaret(editor)).toBe(true);
    expect(commentsState(editor.state)?.activeId).toBe(long);
  });

  it("finds none outside commented words, or while words are selected", async () => {
    await comment(5, 10, "Which one?");
    leaveComments(editor);
    select(editor, 20);
    expect(selectCommentAtCaret(editor)).toBe(false);
    select(editor, 6, 8);
    expect(selectCommentAtCaret(editor)).toBe(false);
    expect(commentsState(editor.state)?.activeId).toBeNull();
  });
});

describe("a click on a word with both a comment and a correction", () => {
  const target = { closest: () => ({}) };
  const click = async (drawer: boolean, cards = true) => {
    vi.stubGlobal("Element", Object);
    vi.stubGlobal("matchMedia", () => ({ matches: drawer }));
    doc = new Y.Doc();
    const block = new Y.XmlElement("paragraph");
    block.insert(0, [new Y.XmlText("I saw teh sea.")]);
    doc.getXmlFragment(YJS_FIELD).insert(0, [block]);
    const checks = checksPlugin({ panel: false, writing: true, cards, dictionary: [], ignoredRules: [] });
    editor = openLive(doc, [CommentTools, Extension.create({ name: "checks", addProseMirrorPlugins: () => [checks] })]);
    await settle();
    const id = await comment(1, 14, "Check this");
    const finding = { id: "teh", kind: "spelling", rule: "Spelling", start: 6, end: 9, excerpt: "teh", message: "", suggestions: ["the"] };
    const marks = DecorationSet.create(editor.state.doc, [Decoration.inline(7, 10, {}, { finding, edges: "" })]);
    editor.view.dispatch(editor.state.tr.setMeta(checks.spec.key!, { status: "ready", marks }));
    const asked: (string | null)[] = [];
    editor.on("showComments", (event) => asked.push(event.id));
    const view = { get state() { return editor.state; }, dispatch: (tr: typeof editor.state.tr) => editor.view.dispatch(tr), editable: true };
    for (const plugin of editor.state.plugins) {
      if (plugin.props.handleClick && /^(comments|checks)/.test((plugin as unknown as { key: string }).key)) {
        plugin.props.handleClick.call(plugin, view as never, 8, { target } as never);
      }
    }
    return { asked, id, card: checksState(editor)!.card };
  };
  afterEach(() => void vi.unstubAllGlobals());

  it("opens the correction alone where the comments would cover it", async () => {
    const { asked, card } = await click(true);
    expect(card).toEqual({ id: "teh", focus: false });
    expect(asked).toEqual([]);
  });
  it("opens both where the comments have their own place", async () => {
    const { asked, id, card } = await click(false);
    expect(card?.id).toBe("teh");
    expect(asked).toEqual([id]);
  });
  it("opens the comment where no correction would open", async () => {
    const { asked, id, card } = await click(true, false);
    expect(card).toBeNull();
    expect(asked).toEqual([id]);
  });
});
