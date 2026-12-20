import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { COMMENTS_FIELD, MAX_COMMENT, arrange, putComment, readComments, removeComment, updateComment, type Comment } from "@/lib/comments/comments";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const comment = (n: number, more: Partial<Comment> = {}): Comment => ({
  id: ID(n), text: `Comment ${n}`, quote: "some words", createdAt: `2026-12-0${n}T10:00:00.000Z`, resolvedAt: null, ...more,
});

describe("reading comments", () => {
  it("gives back what was stored", () => {
    const doc = new Y.Doc();
    putComment(doc, comment(1));
    putComment(doc, comment(2, { resolvedAt: "2026-12-03T10:00:00.000Z" }));
    expect([...readComments(doc).values()]).toEqual([comment(1), comment(2, { resolvedAt: "2026-12-03T10:00:00.000Z" })]);
  });

  it("drops what has the wrong shape and trims what is too long", () => {
    const doc = new Y.Doc();
    const map = doc.getMap(COMMENTS_FIELD);
    map.set("not-an-id", { text: "x", quote: "", createdAt: "" });
    map.set(ID(1), "text");
    map.set(ID(2), { text: 5 });
    map.set(ID(3), { text: "   " });
    map.set(ID(4), new Y.Array());
    map.set(ID(5), { text: "a".repeat(MAX_COMMENT + 5), quote: ["x"], createdAt: "yesterday", resolvedAt: {} });
    map.set(ID(6), { text: "<img src=x onerror=alert(1)>", quote: "q".repeat(500), createdAt: "2026-12-01T10:00:00.000Z" });
    const read = readComments(doc);
    expect([...read.keys()].sort()).toEqual([ID(5), ID(6)]);
    expect(read.get(ID(5))).toEqual({ id: ID(5), text: "a".repeat(MAX_COMMENT), quote: "", createdAt: null, resolvedAt: null });
    expect(read.get(ID(6))?.text).toBe("<img src=x onerror=alert(1)>");
    expect(read.get(ID(6))?.quote).toHaveLength(200);
  });

  it("keeps an edit and a resolve made on two devices at the same time", () => {
    const here = new Y.Doc();
    putComment(here, comment(1));
    const there = new Y.Doc();
    Y.applyUpdate(there, Y.encodeStateAsUpdate(here));
    updateComment(here, ID(1), { text: "Edited" });
    updateComment(there, ID(1), { resolvedAt: "2026-12-04T10:00:00.000Z" });
    Y.applyUpdate(there, Y.encodeStateAsUpdate(here));
    expect(readComments(there).get(ID(1))).toMatchObject({ text: "Edited", resolvedAt: "2026-12-04T10:00:00.000Z" });
  });

  it("does not bring a deleted comment back by editing it, and stores no empty text", () => {
    const doc = new Y.Doc();
    putComment(doc, comment(1));
    updateComment(doc, ID(1), { text: "  " });
    expect(readComments(doc).get(ID(1))?.text).toBe("Comment 1");
    removeComment(doc, ID(1));
    updateComment(doc, ID(1), { text: "Back" });
    expect(readComments(doc).size).toBe(0);
  });
});

describe("arranging comments", () => {
  it("puts them in the order of the text, then those whose text is gone, and resolved ones apart", () => {
    const all = new Map([1, 2, 3, 4, 5].map((n) => [ID(n), comment(n, n === 5 ? { resolvedAt: "2026-12-09T10:00:00.000Z" } : {})]));
    const places = new Map([[ID(3), { from: 5, to: 9 }], [ID(2), { from: 40, to: 45 }], [ID(5), { from: 1, to: 3 }], [ID(9), { from: 2, to: 3 }]]);
    const { open, resolved } = arrange(all, places);
    expect(open.map(({ id, placed }) => [id, placed])).toEqual([[ID(3), true], [ID(2), true], [ID(1), false], [ID(4), false]]);
    expect(resolved.map(({ id }) => id)).toEqual([ID(5)]);
  });
});
