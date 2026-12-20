import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { COMMENTS_FIELD, putComment, readComments, updateComment } from "@/lib/comments/comments";
import type { Project, TreeNode } from "@/lib/types";
import { bookHtml } from "@/server/export/html";
import { buildBook } from "@/server/export/model";
import { toTxt } from "@/server/export/txt";
import { diffFor, editText, hiddenText, mergeUpdates, replaceContent, sameText, toJSON, toPlainText } from "@/server/manuscript/yjs";
import { client, p, stateOf, textIn, write } from "../manuscript/helpers";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
// The editor stores marks that may overlap under their name and a hash of their attributes.
const on = (id: string) => ({ [id === A ? "comment--aaaaaaaa" : "comment--bbbbbbbb"]: { id } });
const saved = (id: string) => ({ id, text: "Zebra, check this.", quote: "ferry", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: null });

const plain = () => write(client(), p("The ferry came in."), p("Nobody waved."));
function commented(doc = plain()) {
  textIn(doc, 0).format(4, 5, on(A));
  putComment(doc, saved(A));
  return doc;
}
/** Highlighted words by comment, as the server reads them. */
function marked(state: Uint8Array) {
  const out: Record<string, string> = {};
  for (const block of toJSON(state).content ?? [])
    for (const node of block.content ?? [])
      for (const mark of node.marks ?? []) if (mark.type === "comment") out[mark.attrs!.id] = (out[mark.attrs!.id] ?? "") + node.text;
  return out;
}

describe("saving comments", () => {
  it("stores a comment that came without any change to the text, and gives it to another window", () => {
    const window = plain();
    const before = stateOf(window);
    putComment(window, saved(A));
    const after = mergeUpdates(before, stateOf(window));
    expect(after).not.toBe(before);
    expect(toPlainText(after)).toBe(toPlainText(before));
    const other = client(before);
    Y.applyUpdate(other, diffFor(after, Y.encodeStateVector(other)));
    expect(readComments(other).get(A)?.text).toBe("Zebra, check this.");
  });

  it("does not take a comment for text: not in the plain text, nor as words that arrived late", () => {
    const window = plain();
    const before = stateOf(window);
    commented(window);
    updateComment(window, A, { text: "Another zebra." });
    expect(toPlainText(stateOf(window))).toBe(toPlainText(before));
    expect(hiddenText(before, stateOf(window))).toEqual({ text: [], waiting: false });
  });

  it("tells a comment from a change to the text or its looks", () => {
    const window = plain();
    const before = stateOf(window);
    expect(sameText(before, stateOf(commented(window)))).toBe(true);
    textIn(window, 1).format(0, 6, { bold: {} });
    expect(sameText(before, stateOf(window))).toBe(false);
    textIn(window, 1).format(0, 6, { bold: null });
    expect(sameText(before, stateOf(window))).toBe(true);
    textIn(window, 1).insert(0, "A");
    expect(sameText(before, stateOf(window))).toBe(false);
  });
});

describe("restoring a version", () => {
  it("keeps every comment, and highlights only what the version had highlighted", () => {
    const window = commented();
    const version = stateOf(window);
    textIn(window, 0).delete(0, 10);
    putComment(window, { ...saved(B), text: "Later" });
    textIn(window, 1).format(0, 6, on(B));
    const restored = replaceContent(stateOf(window), version);
    expect(marked(restored)).toEqual({ [A]: "ferry" });
    expect([...readComments(client(restored)).keys()].sort()).toEqual([A, B]);
  });

  it("leaves comments out of the past as they are now", () => {
    const window = commented();
    const version = stateOf(window);
    client(version).getMap(COMMENTS_FIELD);
    updateComment(window, A, { text: "Edited since" });
    expect(readComments(client(replaceContent(stateOf(window), version))).get(A)?.text).toBe("Edited since");
  });
});

describe("replacing in the whole book", () => {
  const replace = (state: Uint8Array, from: string, insert: string) =>
    editText(state, (text) => (text.includes(from) ? [{ start: text.indexOf(from), end: text.indexOf(from) + from.length, insert }] : [])).state;

  it("keeps the highlight when all or part of its words are replaced", () => {
    const window = commented();
    textIn(window, 0).format(0, 3, { bold: {} });
    const once = replace(stateOf(window), "ferry", "boat");
    expect(marked(once)).toEqual({ [A]: "boat" });
    const twice = replace(once, "The boat", "A ship");
    expect(marked(twice)).toEqual({ [A]: "A ship" });
    expect(toPlainText(twice)).toContain("A ship came in.");
  });

  it("does not spread it past the words that were replaced", () => {
    expect(marked(replace(stateOf(commented()), "came in", "left"))).toEqual({ [A]: "ferry" });
  });
});

describe("exports", () => {
  it("hold nothing of a comment", () => {
    const project = { title: "Book", subtitle: "", frontMatter: {} } as Project;
    const chapter = { id: "c", parentId: null, section: "body", kind: "chapter", title: "One", position: 0 } as TreeNode;
    const bookOf = (state: Uint8Array) => buildBook(project, [chapter], new Map([["c", toJSON(state)]]), new Map());
    const [without, withOne] = [bookOf(stateOf(plain())), bookOf(stateOf(commented()))];
    expect(toTxt(withOne)).toBe(toTxt(without));
    expect(bookHtml(withOne)).toBe(bookHtml(without));
  });
});
