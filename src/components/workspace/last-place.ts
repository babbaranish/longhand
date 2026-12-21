import type { Editor } from "@tiptap/core";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { changes } from "@/lib/editor/changes";
import { recall, remember } from "./state";

/** A line of the text, and how far down the window it stands. */
export interface Line {
  pos: number;
  top: number;
}

/** Below the toolbar, which lies over the top of the page. */
const UNDER_TOOLBAR = 60;

/** The line with the cursor, or the first one in sight while the cursor is out of it. Null while the page is hidden. */
export function lineInSight({ view, state }: Editor, page: HTMLElement): Line | null {
  const { left, top, bottom, width, height } = page.getBoundingClientRect();
  if (height === 0) return null;
  const at = (pos: number): Line => ({ pos, top: view.coordsAtPos(pos).top });
  const caret = at(state.selection.head);
  if (caret.top >= top && caret.top < bottom) return caret;
  const first = view.posAtCoords({ left: left + width / 2, top: top + UNDER_TOOLBAR });
  return first && at(first.pos);
}

/** Scrolls until the line stands where it stood. */
export function putLine({ view, state }: Editor, page: HTMLElement, { pos, top }: Line): void {
  if (page.clientHeight === 0) return;
  page.scrollTop += view.coordsAtPos(Math.min(pos, state.doc.content.size)).top - top;
}

// ---- Remembering it for the next visit ----

const PLACES = "longhand:places";
const MOST = 100;
const PAUSE = 300;

/** Kept as places in the shared text, so they are still true after it was changed elsewhere. */
interface Place {
  id: string;
  caret: unknown;
  line: unknown;
  top: number;
}

/** Oldest first. */
export function readPlaces(text: string | null): Place[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter((place) => typeof place?.id === "string" && Number.isFinite(place.top)) : [];
  } catch {
    // Not ours, or cut short. The chapters open at their start.
    return [];
  }
}

export const addPlace = (places: Place[], place: Place): Place[] => [...places.filter(({ id }) => id !== place.id), place].slice(-MOST);

const placeOf = (documentId: string | null) => readPlaces(recall(PLACES)).find(({ id }) => id === documentId);
export const hasPlace = (documentId: string | null) => placeOf(documentId) !== undefined;

/** Null before the text is in the editor. */
function shared({ state }: Editor) {
  const sync = ySyncPluginKey.getState(state);
  return sync?.binding?.mapping.size ? { doc: sync.doc, type: sync.type, mapping: sync.binding.mapping } : null;
}

export function toShared(editor: Editor, pos: number): unknown {
  const text = shared(editor);
  return text && Y.relativePositionToJSON(absolutePositionToRelativePosition(pos, text.type, text.mapping));
}

/** Null when it can't be told any more. */
export function fromShared(editor: Editor, place: unknown): number | null {
  const text = shared(editor);
  if (!text || !place) return null;
  try {
    const pos = relativePositionToAbsolutePosition(text.doc, text.type, Y.createRelativePositionFromJSON(place), text.mapping);
    return pos === null ? null : Math.max(0, Math.min(pos, editor.state.doc.content.size));
  } catch {
    return null;
  }
}

/** Puts the cursor and the page back where they were in this draft, unless `fresh`, and remembers them from then on. */
export function keepPlace(editor: Editor, documentId: string, page: HTMLElement, { fresh }: { fresh: boolean }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: Line | null = null;

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const line = lineInSight(editor, page);
    if (!line) return;
    const place = { id: documentId, caret: toShared(editor, editor.state.selection.head), line: toShared(editor, line.pos), top: line.top };
    remember(PLACES, JSON.stringify(addPlace(readPlaces(recall(PLACES)), place)));
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, PAUSE);
  };
  const leave = () => { if (timer !== undefined) save(); };

  /** While something else is in the text's place, the page cannot be scrolled. It is when the text is back. */
  const show = () => {
    if (!waiting || page.clientHeight === 0) return;
    // The window may be lower than it was.
    putLine(editor, page, { ...waiting, top: Math.min(waiting.top, page.getBoundingClientRect().bottom - UNDER_TOOLBAR) });
    waiting = null;
  };
  /** Text that comes in from another device, a moment after the chapter opened or later, does not move the writer's line. */
  let held: (Line & { isCaret: boolean }) | null = null;
  const hold = ({ transaction }: { transaction: Transaction }) => {
    const sync = transaction.getMeta(ySyncPluginKey);
    const line = sync?.isChangeOrigin && !sync.isUndoRedoOperation && transaction.docChanged ? lineInSight(editor, page) : null;
    held = line && { ...line, isCaret: line.pos === editor.state.selection.head };
  };
  const release = ({ transaction }: { transaction: Transaction }) => {
    if (held) putLine(editor, page, { pos: held.isCaret ? editor.state.selection.head : changes(transaction).map(held.pos), top: held.top });
    held = null;
  };
  const start = () => {
    if (!shared(editor)) return;
    editor.off("transaction", start);
    const last = fresh ? undefined : placeOf(documentId);
    const caret = last ? fromShared(editor, last.caret) : null;
    const line = last ? fromShared(editor, last.line) : null;
    if (caret !== null) {
      const { tr } = editor.state;
      editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(caret))));
    }
    if (last && line !== null) waiting = { pos: line, top: last.top };
    show();
    editor.on("beforeTransaction", hold);
    editor.on("transaction", release);
    editor.on("selectionUpdate", soon);
    page.addEventListener("scroll", soon);
    window.addEventListener("pagehide", leave);
  };
  // The text comes into a new editor a moment after it was made.
  editor.on("transaction", start);
  start();

  return {
    show,
    stop() {
      clearTimeout(timer);
      editor.off("transaction", start);
      editor.off("beforeTransaction", hold);
      editor.off("transaction", release);
      editor.off("selectionUpdate", soon);
      page.removeEventListener("scroll", soon);
      window.removeEventListener("pagehide", leave);
    },
    leave,
  };
}
