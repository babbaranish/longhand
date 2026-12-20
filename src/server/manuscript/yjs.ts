import type { JSONContent } from "@tiptap/core";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";
import { AppError } from "@/server/errors";

type Parent = Y.XmlFragment | Y.XmlElement;

/** Stands in for an inline image or line break, so that a match cannot run across it. */
const OBJECT = "\uFFFC";

const unreadable = () =>
  new AppError("invalid", "This text arrived damaged and was not saved. Reload the page and try again.");

function apply(doc: Y.Doc, update: Uint8Array) {
  try {
    Y.applyUpdate(doc, update);
  } catch {
    throw unreadable();
  }
}

function withDoc<T>(state: Uint8Array, run: (doc: Y.Doc) => T): T {
  const doc = new Y.Doc({ gc: true });
  try {
    apply(doc, state);
    return run(doc);
  } finally {
    doc.destroy();
  }
}

function readVector(stateVector: Uint8Array): Map<number, number> {
  try {
    return Y.decodeStateVector(stateVector);
  } catch {
    throw unreadable();
  }
}

const content = (doc: Y.Doc) => doc.getXmlFragment(YJS_FIELD);

/** No content at all, not even a blank paragraph: two windows would each add their own. */
export function emptyState(): Uint8Array {
  return withDoc(new Uint8Array([0, 0]), (doc) => Y.encodeStateAsUpdate(doc));
}

/** Returns `state` itself, the same object, when the update brings nothing new. */
export function mergeUpdates(state: Uint8Array, update: Uint8Array): Uint8Array {
  if (update.length === 0) return state;
  return withDoc(state, (doc) => {
    const before = Y.encodeStateAsUpdate(doc);
    apply(doc, update);
    // Compared as bytes because Yjs fires no event for updates it has to hold back until an earlier one arrives.
    const after = Y.encodeStateAsUpdate(doc);
    return Buffer.compare(before, after) === 0 ? state : after;
  });
}

/** What a window is missing. An empty state vector means it has nothing yet. */
export function diffFor(state: Uint8Array, stateVector: Uint8Array): Uint8Array {
  return withDoc(state, (doc) => {
    try {
      return Y.encodeStateAsUpdate(doc, stateVector.length > 0 ? stateVector : undefined);
    } catch {
      throw unreadable();
    }
  });
}

/**
 * True when edits are stored but cannot be shown because earlier ones are missing, and this window has them. That
 * happens when the database is restored from a backup under an open window. A window that cannot help is not asked.
 */
export function needsResend(state: Uint8Array, stateVector: Uint8Array): boolean {
  if (stateVector.length === 0) return false;
  return withDoc(state, (doc) => {
    if (!doc.store.pendingStructs && !doc.store.pendingDs) return false;
    return [...Y.decodeStateVector(stateVector)].some(([client, clock]) => clock > Y.getState(doc.store, client));
  });
}

/**
 * The words an update adds that would not be seen, because the paragraph they were typed into is gone from `state`.
 * Words the same update removes again do not count. `waiting` means some depend on edits that `state` does not have.
 */
export function hiddenText(state: Uint8Array, update: Uint8Array): { text: string[]; waiting: boolean } {
  return withDoc(state, (doc) => {
    const known = Y.decodeStateVector(Y.encodeStateVector(doc));
    apply(doc, update);
    const { structs, ds } = Y.decodeUpdate(update);
    const text: string[] = [];
    let waiting = false;
    for (const struct of structs) {
      if (!(struct instanceof Y.Item) || !(struct.content instanceof Y.ContentString)) continue;
      const { client, clock } = struct.id;
      const end = clock + struct.length;
      const arrived = Math.min(end, Y.getState(doc.store, client));
      if (arrived < end) waiting = true;
      let hidden = "";
      let at = Math.max(clock, known.get(client) ?? 0);
      while (at < arrived) {
        const stored = Y.getItem(doc.store, Y.createID(client, at));
        const next = Math.min(arrived, stored.id.clock + stored.length);
        for (; stored.deleted && at < next; at++) {
          if (!Y.isDeleted(ds, Y.createID(client, at))) hidden += struct.content.str[at - clock];
        }
        at = next;
      }
      if (hidden.trim() !== "") text.push(hidden);
    }
    return { text, waiting };
  });
}

/**
 * Whether an update removes words that can be seen in `state`. With `seen`, the state vector of the device that sent it,
 * only words that device did not know about count: it cannot have meant to remove those.
 */
export function removesText(state: Uint8Array, update: Uint8Array, seen?: Uint8Array): boolean {
  const from = seen?.length ? readVector(seen) : new Map<number, number>();
  // Read without building the document: with one device writing, this is all that a save costs.
  const unseen = [...readVector(Y.encodeStateVectorFromUpdate(state))].filter(([client, clock]) => clock > (from.get(client) ?? 0));
  if (unseen.length === 0) return false;
  return withDoc(state, (doc) => {
    // Copied first, because the update splits and empties the pieces it removes.
    const words: { client: number; start: number; text: string }[] = [];
    for (const [client] of unseen) {
      for (const struct of doc.store.clients.get(client) ?? []) {
        if (!(struct instanceof Y.Item) || struct.deleted || !(struct.content instanceof Y.ContentString)) continue;
        const start = Math.max(struct.id.clock, from.get(client) ?? 0);
        const text = struct.content.str.slice(start - struct.id.clock);
        if (text.trim() !== "") words.push({ client, start, text });
      }
    }
    apply(doc, update);
    return words.some(({ client, start, text }) => {
      for (let at = 0; at < text.length; ) {
        const stored = Y.getItem(doc.store, Y.createID(client, start + at));
        const next = stored.id.clock + stored.length - start;
        if (stored.deleted && text.slice(at, next).trim() !== "") return true;
        at = next;
      }
      return false;
    });
  });
}

export function appendText(state: Uint8Array, paragraphs: string[]): Uint8Array {
  return withDoc(state, (doc) => {
    const blocks = paragraphs.map((text) => {
      const block = new Y.XmlElement("paragraph");
      block.insert(0, [new Y.XmlText(text)]);
      return block;
    });
    content(doc).insert(content(doc).length, blocks);
    return Y.encodeStateAsUpdate(doc);
  });
}

/** The innermost elements in reading order: those holding text, and childless ones such as a scene break. */
function leafBlocks(parent: Parent): Parent[] {
  const children = parent.toArray();
  if (children.length === 0 || children.some((child) => child instanceof Y.XmlText)) return [parent];
  return children.flatMap((child) => (child instanceof Y.XmlElement ? leafBlocks(child) : []));
}

const nameOf = (node: unknown) => (node instanceof Y.XmlElement ? node.nodeName : null);

const runText = (text: Y.XmlText): string =>
  text.toDelta().map((op: { insert: unknown }) => (typeof op.insert === "string" ? op.insert : OBJECT)).join("");

export function toPlainText(state: Uint8Array): string {
  return withDoc(state, (doc) =>
    leafBlocks(content(doc))
      .map((block) => {
        if (nameOf(block) === "sceneBreak") return "* * *";
        return block
          .toArray()
          .map((child) => (child instanceof Y.XmlText ? runText(child) : nameOf(child) === "hardBreak" ? "\n" : ""))
          .join("");
      })
      .filter((text) => text !== "")
      .join("\n\n")
      // Postgres text cannot hold a null character: one pasted in would stop the chapter from ever saving again.
      .replaceAll("\0", ""),
  );
}

const json = (doc: Y.Doc) => yXmlFragmentToProsemirrorJSON(content(doc)) as JSONContent;

export function toJSON(state: Uint8Array): JSONContent {
  return withDoc(state, json);
}

function withoutComments(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const content: JSONContent[] = [];
  let before = "";
  for (const child of node.content.map(withoutComments)) {
    const marks = child.marks?.filter((mark) => mark.type !== "comment") ?? [];
    const looks = child.type === "text" ? JSON.stringify(marks) : "";
    // A comment splits the text around it. Without it the pieces are one again.
    if (looks && looks === before) content.push({ ...child, marks, text: `${content.pop()!.text}${child.text}` });
    else content.push(child.type === "text" ? { ...child, marks } : child);
    before = looks;
  }
  return { ...node, content };
}

/** Whether two states hold the same text, looks and pictures, whatever their comments. */
export function sameText(a: Uint8Array, b: Uint8Array): boolean {
  return JSON.stringify(withoutComments(toJSON(a))) === JSON.stringify(withoutComments(toJSON(b)));
}

/**
 * An ordinary edit, so a window that missed it still merges cleanly. Blocks that are already the same at the
 * start and end are left in place: what another window typed into them offline would vanish with them.
 */
export function replaceContent(state: Uint8Array, from: Uint8Array): Uint8Array {
  return withDoc(state, (doc) =>
    withDoc(from, (source) => {
      const have = (json(doc).content ?? []).map((block) => JSON.stringify(block));
      const want = (json(source).content ?? []).map((block) => JSON.stringify(block));
      const shorter = Math.min(have.length, want.length);
      let start = 0;
      while (start < shorter && have[start] === want[start]) start++;
      let end = 0;
      while (end < shorter - start && have[have.length - 1 - end] === want[want.length - 1 - end]) end++;

      const blocks = content(source).toArray().slice(start, want.length - end);
      doc.transact(() => {
        content(doc).delete(start, have.length - start - end);
        content(doc).insert(start, blocks.map((block) => block.clone()) as Y.XmlElement[]);
      });
      return Y.encodeStateAsUpdate(doc);
    }),
  );
}

type Edit = { start: number; end: number; insert: string };
type Run = { text: Y.XmlText | null; start: number; end: number };

/** The marks on the character at `index`. */
function marksAt(text: Y.XmlText, index: number): Record<string, unknown> {
  let at = 0;
  for (const op of text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
    at += typeof op.insert === "string" ? op.insert.length : 1;
    if (index < at) return { ...op.attributes };
  }
  return {};
}

/** The comments on any part of a range. Marks that may overlap are stored under their name and a hash. */
function commentsOn(text: Y.XmlText, from: number, to: number): Record<string, unknown> {
  const found: Record<string, unknown> = {};
  let at = 0;
  for (const op of text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
    const start = at;
    at += typeof op.insert === "string" ? op.insert.length : 1;
    if (at <= from || start >= to) continue;
    for (const [name, value] of Object.entries(op.attributes ?? {})) if (name.startsWith("comment--")) found[name] = value;
  }
  return found;
}

/** Applies one block's edits from right to left, so that earlier positions stay true. Returns how many were made. */
function editBlock(block: Parent, edit: (text: string) => Edit[]): number {
  const runs: Run[] = [];
  let text = "";
  for (const child of block.toArray()) {
    const piece = child instanceof Y.XmlText ? runText(child) : OBJECT;
    runs.push({ text: child instanceof Y.XmlText ? child : null, start: text.length, end: text.length + piece.length });
    text += piece;
  }

  let changes = 0;
  let limit = text.length;
  for (const { start, end, insert } of [...edit(text)].sort((a, b) => b.start - a.start)) {
    if (start < 0 || start >= end || end > limit) throw new Error("Edits must be inside the text, not empty and not overlap");
    limit = start;
    const touched = runs.filter((run) => run.start < end && run.end > start);
    if (touched.some((run) => !run.text)) continue;
    const first = touched[0];
    const marks = marksAt(first.text!, start - first.start);
    for (const run of touched) {
      const from = Math.max(start, run.start);
      const to = Math.min(end, run.end);
      // A comment on any of the old words stays, on all of the new ones.
      Object.assign(marks, commentsOn(run.text!, from - run.start, to - run.start));
      run.text!.delete(from - run.start, to - from);
    }
    first.text!.insert(start - first.start, insert, marks);
    changes++;
  }
  return changes;
}

export function editText(state: Uint8Array, edit: (text: string) => Edit[]): { state: Uint8Array; changes: number } {
  return withDoc(state, (doc) => {
    let changes = 0;
    doc.transact(() => {
      for (const block of leafBlocks(content(doc))) {
        if (block.length > 0) changes += editBlock(block, edit);
      }
    });
    return { state: changes > 0 ? Y.encodeStateAsUpdate(doc) : state, changes };
  });
}
