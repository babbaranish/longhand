"use client";

import "./comments.css";
import { Extension, type Editor } from "@tiptap/core";
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { cardFor } from "@/lib/checks/extension";
import { changes } from "@/lib/editor/changes";
import { cleanComment, type Comment, COMMENTS_FIELD, MAX_QUOTE, type Places, putComment, readComments, removeComment } from "./comments";

declare module "@tiptap/core" {
  interface EditorEvents {
    /** The writer asked for the comments: for a new one, or for the one whose words were clicked. */
    showComments: { id: string | null };
  }
}

/** A comment being written. It is not in the document yet, so giving up leaves nothing behind. */
interface Draft {
  id: string;
  from: number;
  to: number;
  quote: string;
  text: string;
}
interface CommentsState {
  comments: ReadonlyMap<string, Comment>;
  places: Places;
  draft: Draft | null;
  activeId: string | null;
  decorations: DecorationSet;
}
type Meta = Partial<Pick<CommentsState, "comments" | "draft" | "activeId">>;

const key = new PluginKey<CommentsState>("comments");

/** Below this width the comments open in a drawer over the text, not beside it. The same as in Workspace.tsx. */
const DRAWER = "(width < 64rem)";

export const commentsState = (state: EditorState): CommentsState | undefined => key.getState(state);

const docOf = (state: EditorState): Y.Doc | undefined => ySyncPluginKey.getState(state)?.doc;
const undoOf = (state: EditorState) => yUndoPluginKey.getState(state)?.undoManager;
const set = (view: EditorView, meta: Meta) => view.dispatch(view.state.tr.setMeta(key, meta));
const wordsIn = (doc: Node, from: number, to: number) => doc.textBetween(from, to, " ").replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE);

const idsOn = (node: Node | null | undefined): string[] =>
  node?.marks.filter((mark) => mark.type.name === "comment").map((mark) => String(mark.attrs.id)) ?? [];

/** The pieces of text that belong to a comment, in reading order. */
function eachPiece(doc: Node, visit: (id: string, from: number, to: number) => void) {
  doc.descendants((node, from) => {
    if (node.isText) for (const id of idsOn(node)) visit(id, from, from + node.nodeSize);
  });
}

function build(doc: Node, value: Omit<CommentsState, "places" | "decorations">): CommentsState {
  const { comments, draft, activeId } = value;
  const places = new Map<string, { from: number; to: number }>();
  const decorations: Decoration[] = [];
  const draw = (from: number, to: number, active: boolean, description: string) =>
    decorations.push(
      Decoration.inline(from, to, {
        class: active ? "comment comment-active" : "comment",
        role: "mark",
        "aria-description": description,
      }),
    );
  eachPiece(doc, (id, from, to) => {
    const comment = comments.get(id);
    if (!comment) return;
    places.set(id, { from: places.get(id)?.from ?? from, to });
    if (!comment.resolvedAt) draw(from, to, id === activeId, `Comment: ${comment.text}`);
  });
  if (draft && draft.from < draft.to) draw(draft.from, draft.to, true, "New comment");
  return { ...value, places, decorations: DecorationSet.create(doc, decorations) };
}

function apply(tr: Transaction, value: CommentsState): CommentsState {
  const meta: Meta | undefined = tr.getMeta(key);
  if (!tr.docChanged && !meta) return value;
  let { draft } = value;
  // Typing in the comment box changes nothing that is drawn.
  if (!tr.docChanged && draft && meta?.draft?.id === draft.id) return { ...value, draft: meta.draft };
  if (draft && tr.docChanged) {
    // shortcut: changes from another window count as one, so words between two of them lose the highlight of a comment
    // still being written. The comment itself is kept. Needs relative positions if that ever happens in practice.
    const map = changes(tr);
    const from = map.map(draft.from, 1);
    draft = { ...draft, from, to: Math.max(from, map.map(draft.to, -1)) };
  }
  return build(tr.doc, { comments: value.comments, activeId: value.activeId, draft, ...meta });
}

/** Keeps the comments in step with the document, where undo and other windows change them too. */
class Reader {
  private map: Y.Map<unknown> | undefined;
  private waiting = false;
  private gone = false;

  constructor(private view: EditorView) {
    const { state } = view;
    this.map = docOf(state)?.getMap(COMMENTS_FIELD);
    this.map?.observeDeep(this.changed);
    // One undo takes back the highlight and its comment together.
    if (this.map) undoOf(state)?.addToScope(this.map);
  }

  destroy() {
    this.gone = true;
    this.map?.unobserveDeep(this.changed);
  }

  // Yjs reports this before the text of the same change has reached the editor. Touching the editor now would write the
  // old text back.
  private changed = () => {
    if (this.waiting) return;
    this.waiting = true;
    queueMicrotask(() => {
      this.waiting = false;
      const doc = !this.gone && docOf(this.view.state);
      if (doc) set(this.view, { comments: readComments(doc) });
    });
  };
}

/** Copied words come without their comment. Words that were cut, or dragged somewhere else, keep it. */
function cleanSlice(slice: Slice, view: EditorView, copying: boolean): Slice {
  const { doc, selection } = view.state;
  const { comments } = key.getState(view.state)!;
  const elsewhere = new Set<string>();
  // The selection is about to be replaced, or is what is being moved.
  const staying = view.dragging && copying;
  eachPiece(doc, (id, from, to) => {
    if (staying || from < selection.from || to > selection.to) elsewhere.add(id);
  });
  const after = idsOn(selection.$to.nodeAfter);
  const around = idsOn(selection.$from.nodeBefore).filter((id) => after.includes(id));
  const keeps = (id: string) => comments.has(id) && (!elsewhere.has(id) || (!view.dragging && around.includes(id)));
  const clean = (fragment: Fragment): Fragment =>
    Fragment.from(
      fragment.content.map((node) =>
        node.isText
          ? node.mark(node.marks.filter((mark) => mark.type.name !== "comment" || keeps(String(mark.attrs.id))))
          : node.copy(clean(node.content)),
      ),
    );
  return new Slice(clean(slice.content), slice.openStart, slice.openEnd);
}

/** Draws the comments of the chapter and holds the one being written. */
export const CommentTools = Extension.create({
  name: "comments",
  addProseMirrorPlugins() {
    const { editor } = this;
    let copying = false;
    return [
      new Plugin<CommentsState>({
        key,
        state: {
          init: (_, state) => {
            const doc = docOf(state);
            return build(state.doc, { comments: doc ? readComments(doc) : new Map(), draft: null, activeId: null });
          },
          apply,
        },
        view: (view) => new Reader(view),
        props: {
          decorations: (state) => key.getState(state)?.decorations,
          transformPasted: (slice, view) => cleanSlice(slice, view, copying),
          handleDOMEvents: {
            // The key that makes dragging copy, which differs by system, is only known here.
            drop(_view, event) {
              copying = event.altKey || event.ctrlKey;
              return false;
            },
          },
          handleClick(view, pos, event) {
            const on = event.target instanceof Element && event.target.closest(".comment");
            const id = on ? commentAt(view.state, pos) : null;
            if (id !== key.getState(view.state)!.activeId) set(view, { activeId: id });
            // A drawer would cover the correction that the same click opens, and so close it again.
            if (id && !(cardFor(view, pos, event) && matchMedia(DRAWER).matches)) editor.emit("showComments", { id });
            return false;
          },
        },
      }),
    ];
  },
});

/** The open comment at a position, or the shortest where they overlap. */
function commentAt(state: EditorState, pos: number): string | null {
  const { comments, places } = key.getState(state)!;
  const at = state.doc.resolve(pos);
  const length = (id: string) => places.get(id)!.to - places.get(id)!.from;
  const ids = [...idsOn(at.nodeBefore), ...idsOn(at.nodeAfter)].filter((id) => comments.get(id)?.resolvedAt === null);
  return ids.sort((a, b) => length(a) - length(b))[0] ?? null;
}

/** Makes the comment the caret is in the active one. False when it is in none, or words are selected. */
export function selectCommentAtCaret({ state, view }: Editor): boolean {
  const id = state.selection.empty && key.getState(state) ? commentAt(state, state.selection.head) : null;
  if (id) set(view, { activeId: id });
  return id !== null;
}

export function canComment({ selection, doc }: EditorState): boolean {
  return !(selection instanceof NodeSelection) && !selection.empty && wordsIn(doc, selection.from, selection.to) !== "";
}

/** Highlights the selected words and asks for the comment box. An unfinished comment is kept and shown again. */
export function startComment(editor: Editor): boolean {
  const { state, view } = editor;
  const value = key.getState(state);
  if (!value || !editor.isEditable) return false;
  if (!value.draft?.text.trim()) {
    if (!canComment(state)) return false;
    const { from, to } = state.selection;
    const draft = { id: crypto.randomUUID(), from, to, quote: wordsIn(state.doc, from, to), text: "" };
    set(view, { draft, activeId: null });
  }
  editor.emit("showComments", { id: null });
  return true;
}

export function setDraftText(editor: Editor, text: string): void {
  const draft = key.getState(editor.state)?.draft;
  if (draft) set(editor.view, { draft: { ...draft, text } });
}

export function cancelDraft(editor: Editor): void {
  set(editor.view, { draft: null });
}

/** Stores the comment and its highlight as one undo step. An empty one is given up. */
export function finishDraft(editor: Editor): string | null {
  const { state, view } = editor;
  const draft = key.getState(state)?.draft;
  const doc = docOf(state);
  if (!draft || !doc || !editor.isEditable) return null;
  const { id, from, to } = draft;
  const text = cleanComment(draft.text);
  if (!text) {
    cancelDraft(editor);
    return null;
  }
  const quote = wordsIn(state.doc, from, to) || draft.quote;
  const undo = undoOf(state);
  undo?.stopCapturing();
  putComment(doc, { id, text, quote, createdAt: new Date().toISOString(), resolvedAt: null }, ySyncPluginKey);
  const tr = state.tr.setMeta(key, { draft: null, activeId: id, comments: readComments(doc) } satisfies Meta);
  if (from < to) {
    tr.addMark(from, to, state.schema.marks.comment.create({ id }));
    // The words are still selected. Back in the text, the next key would replace them.
    if (state.selection.from === from && state.selection.to === to) tr.setSelection(TextSelection.near(tr.doc.resolve(to), -1));
  }
  view.dispatch(tr);
  undo?.stopCapturing();
  return id;
}

/** The mark stays on the words, unseen, so that the comment can come back to them. Returns what brings it back. */
export function deleteComment(editor: Editor, id: string): () => void {
  const { state } = editor;
  const doc = docOf(state);
  const comment = key.getState(state)?.comments.get(id);
  if (!doc || !comment || !editor.isEditable) return () => {};
  const undo = undoOf(state);
  undo?.stopCapturing();
  removeComment(doc, id, ySyncPluginKey);
  undo?.stopCapturing();
  return () => putComment(doc, comment, ySyncPluginKey);
}

/** The writer leaves the comments or the chapter. What was written is stored, whether or not they chose Save. */
export function leaveComments(editor: Editor): void {
  const value = key.getState(editor.state);
  if (value?.draft) finishDraft(editor);
  if (value?.draft || value?.activeId) set(editor.view, { activeId: null });
}

/** Emphasises a comment's words and puts the caret there. Without focus, the keyboard stays in the panel. */
export function showComment(editor: Editor, id: string, { focus = true } = {}): void {
  const { state, view } = editor;
  const place = key.getState(state)?.places.get(id);
  const tr = state.tr.setMeta(key, { activeId: id } satisfies Meta);
  if (place) tr.setSelection(TextSelection.near(tr.doc.resolve(place.from), 1));
  view.dispatch(tr);
  if (!place) return;
  if (focus) view.focus();
  const { node } = view.domAtPos(place.from + 1);
  // ProseMirror only scrolls to a selection that has focus. A resolved comment is not drawn.
  (view.dom.querySelector(".comment-active") ?? node.parentElement)?.scrollIntoView({ block: "nearest" });
}

export const commentDocument = (editor: Editor) => docOf(editor.state);
