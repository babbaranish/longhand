import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { Project, TreeNode } from "@/lib/types";
import { buildBook } from "@/server/export/model";
import { toTxt } from "@/server/export/txt";

const project = {
  id: "p1",
  title: "The Book",
  subtitle: "A Novel",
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
  frontMatter: {
    author: "Ada",
    copyright: "Copyright 2026 Ada",
    dedication: "For Mum",
    acknowledgements: "Thanks to everyone.",
  },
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
    title: "",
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
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const text = (value: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text: value, marks });
const item = (...content: JSONContent[]): JSONContent => ({ type: "listItem", content });

describe("toTxt", () => {
  it("writes a small book with every node type as an exact string", () => {
    const tree = [
      node("fp", { section: "front", kind: "page", title: "Foreword" }),
      node("part", { kind: "part", title: "Part One", position: 1 }),
      node("ch1", { parentId: "part", title: "The Harbour" }),
      node("loose", { title: "Chapter 2", position: 2 }),
      node("s1", { kind: "scene", parentId: "ch1" }),
      node("s2", { kind: "scene", parentId: "loose" }),
      node("bk", { section: "back", kind: "page", title: "Notes" }),
    ];
    const contents = new Map<string, JSONContent>([
      ["fp", doc(p(text("First line.")))],
      [
        "ch1",
        doc(
          { type: "heading", attrs: { level: 2 }, content: [text("Night")] },
          p(text("Bold", [{ type: "bold" }]), text(" and plain")),
          { type: "bulletList", content: [item(p(text("one"))), item(p(text("two")))] },
          { type: "orderedList", attrs: { start: 1 }, content: [item(p(text("first"))), item(p(text("second")))] },
          { type: "blockquote", content: [p(text("Quoted.")), p(text("More."))] },
          { type: "image", attrs: { assetId: "a1", alt: "" } },
          p(text("Line one"), { type: "hardBreak" }, text("Line two")),
          { type: "sceneBreak" },
          p(text("After the break.")),
        ),
      ],
      ["s1", doc(p(text("Scene text.")))],
      ["s2", doc(p(text("Second chapter.")))],
      ["bk", doc(p(text("Back text.")))],
    ]);
    const book = buildBook(project, tree, contents, new Map());

    expect(toTxt(book)).toBe(
      [
        "The Book",
        "A Novel",
        "Ada",
        "Copyright 2026 Ada",
        "For Mum",
        "Foreword",
        "First line.",
        "Part One",
        "Chapter 1\nThe Harbour",
        [
          "Night",
          "Bold and plain",
          "- one\n- two",
          "1. first\n2. second",
          "    Quoted.\n\n    More.",
          "Line one\nLine two",
          "* * *",
          "After the break.",
        ].join("\n\n"),
        "* * *",
        "Scene text.",
        "Chapter 2\n\nSecond chapter.",
        "Thanks to everyone.",
        "Notes",
        "Back text.",
      ]
        .join("\n\n")
        .concat("\n"),
    );
  });
});

describe("toTxt print rules", () => {
  /** A bare front page with no title, so the output is just its blocks. */
  const pageOnly = (content: JSONContent[]) => {
    const bare = { ...project, title: "", subtitle: "", frontMatter: {} };
    const tree = [node("fp", { section: "front", kind: "page", title: "" })];
    return toTxt(buildBook(bare, tree, new Map([["fp", doc(...content)]]), new Map()));
  };

  it("numbers a multi-paragraph list item once and keeps the start value", () => {
    const list: JSONContent = {
      type: "orderedList",
      attrs: { start: 5 },
      content: [item(p(text("a")), p(text("b"))), item(p(text("c")))],
    };
    expect(pageOnly([list])).toBe("5. a\n   b\n6. c\n");
  });

  it("prints one scene break when a scene ends with one", () => {
    const tree = [node("fp", { section: "front", kind: "page", title: "" }), node("s1", { kind: "scene", parentId: "fp" })];
    const bare = { ...project, title: "", subtitle: "", frontMatter: {} };
    const contents = new Map<string, JSONContent>([
      ["fp", doc(p(text("One.")), { type: "sceneBreak" })],
      ["s1", doc(p(text("Two.")))],
    ]);
    expect(toTxt(buildBook(bare, tree, contents, new Map()))).toBe("One.\n\n* * *\n\nTwo.\n");
  });

  it("keeps blank paragraphs as blank lines", () => {
    expect(pageOnly([p(text("A")), { type: "paragraph" }, p(text("B"))])).toBe("A\n\n\n\nB\n");
  });
});
