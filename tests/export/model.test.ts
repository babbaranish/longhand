import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { Project, TreeNode } from "@/lib/types";
import { type BookChapter, type BookImage, buildBook, chapterHeading } from "@/server/export/model";

const project = {
  id: "p1",
  title: "The Book",
  subtitle: "",
  description: "",
  synopsis: "",
  type: "novel",
  genre: "",
  status: "drafting",
  cloth: "bottle",
  targetWords: null,
  wordCount: 0,
  coverAssetId: null,
  chapterCount: 0,
  frontMatter: { author: "Ada" },
  lastOpenedAt: null,
  archivedAt: null,
  deletedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
} satisfies Project;

function node(id: string, overrides: Partial<TreeNode>): TreeNode {
  return {
    id,
    projectId: "p1",
    parentId: null,
    section: "body",
    kind: "chapter",
    title: id,
    description: "",
    notes: "",
    status: null,
    documentId: id,
    position: 0,
    wordCount: 0,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const para = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const empty = (): JSONContent => doc({ type: "paragraph" });

const noImages = new Map<string, BookImage>();

describe("buildBook ordering", () => {
  it("puts front pages in front, back pages in back and leaves their numbers null", () => {
    const tree = [
      node("back1", { section: "back", kind: "page", title: "Acknowledgements page", position: 0 }),
      node("front2", { section: "front", kind: "page", title: "Foreword", position: 1 }),
      node("front1", { section: "front", kind: "page", title: "Preface", position: 0 }),
      node("ch1", { position: 0 }),
    ];
    const book = buildBook(project, tree, new Map(), noImages);
    expect(book.front.map((c) => [c.id, c.kind, c.number])).toEqual([
      ["front1", "page", null],
      ["front2", "page", null],
    ]);
    expect(book.back.map((c) => [c.id, c.kind, c.number])).toEqual([["back1", "page", null]]);
    expect(book.parts).toEqual([{ title: null, chapters: [expect.objectContaining({ id: "ch1", number: 1 })] }]);
  });

  it("keeps parts and loose chapters in body order and numbers chapters across the whole book", () => {
    const tree = [
      node("looseA", { position: 0 }),
      node("part1", { kind: "part", title: "Part One", position: 1 }),
      node("p1c2", { parentId: "part1", position: 1 }),
      node("p1c1", { parentId: "part1", position: 0 }),
      node("looseB", { position: 2 }),
      node("part2", { kind: "part", title: "Part Two", position: 3 }),
      node("p2c1", { parentId: "part2", position: 0 }),
      node("looseC", { position: 4 }),
    ];
    const book = buildBook(project, tree, new Map(), noImages);
    expect(
      book.parts.map((part) => [part.title, part.chapters.map((c) => [c.id, c.number])]),
    ).toEqual([
      [null, [["looseA", 1]]],
      ["Part One", [["p1c1", 2], ["p1c2", 3]]],
      [null, [["looseB", 4]]],
      ["Part Two", [["p2c1", 5]]],
      [null, [["looseC", 6]]],
    ]);
  });

  it("puts the chapter's own text first, then its child scenes in order, skipping empty documents", () => {
    const tree = [
      node("ch", { position: 0 }),
      node("s2", { kind: "scene", parentId: "ch", position: 1 }),
      node("s1", { kind: "scene", parentId: "ch", position: 0 }),
      node("s3", { kind: "scene", parentId: "ch", position: 2 }),
    ];
    const contents = new Map<string, JSONContent>([
      ["ch", doc(para("own"))],
      ["s1", doc(para("one"))],
      ["s2", empty()],
      ["s3", doc(para("three"))],
    ]);
    const [chapter] = buildBook(project, tree, contents, noImages).parts[0].chapters;
    expect(chapter.scenes).toEqual([doc(para("own")), doc(para("one")), doc(para("three"))]);
  });

  it("skips the chapter's own text when it is empty", () => {
    const tree = [node("ch", { position: 0 }), node("s1", { kind: "scene", parentId: "ch", position: 0 })];
    const contents = new Map<string, JSONContent>([
      ["ch", empty()],
      ["s1", doc(para("scene"))],
    ]);
    const [chapter] = buildBook(project, tree, contents, noImages).parts[0].chapters;
    expect(chapter.scenes).toEqual([doc(para("scene"))]);
  });
});

describe("chapterHeading", () => {
  const chapter = (number: number | null, title: string): BookChapter => ({
    id: "x",
    kind: number === null ? "page" : "chapter",
    number,
    title,
    scenes: [],
  });

  it("prints the label once when the title is empty or already the label", () => {
    expect(chapterHeading(chapter(3, ""))).toEqual({ label: "Chapter 3", title: null });
    expect(chapterHeading(chapter(3, "Chapter 3"))).toEqual({ label: "Chapter 3", title: null });
    expect(chapterHeading(chapter(3, "  chapter 3 "))).toEqual({ label: "Chapter 3", title: null });
  });

  it("prints the label and the title for a real title", () => {
    expect(chapterHeading(chapter(3, "The Harbour"))).toEqual({ label: "Chapter 3", title: "The Harbour" });
  });

  it("gives pages no label and keeps the title", () => {
    expect(chapterHeading(chapter(null, "Foreword"))).toEqual({ label: null, title: "Foreword" });
    expect(chapterHeading(chapter(null, ""))).toEqual({ label: null, title: null });
  });
});
