import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChapterEdge } from "@/components/chapters/ChapterEdge";
import { OutlineView } from "@/components/outline/OutlineView";
import { ToastProvider } from "@/components/ui";
import { TreeQueue } from "@/components/workspace/tree-queue";
import type { Project, TreeNode } from "@/lib/types";
import { node } from "../workspace/book";

// The workspace only draws in the browser, so these stores have no snapshot for a server. Here the same one will do.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useSyncExternalStore: (on: never, get: () => unknown, server = get) => react.useSyncExternalStore(on, get, server) };
});
vi.mock("@/lib/manuscript/local", () => ({ syncLeftovers: async () => {} }));

const none = () => {};
const outline = (nodes: TreeNode[]) => renderToStaticMarkup(createElement(ToastProvider, null, createElement(OutlineView, {
  project: { id: "book" } as Project, nodes, queue: new TreeQueue(nodes), onOpenText: none, onClose: none,
})));
const rail = (tree: TreeNode[], live?: TreeNode[]) => renderToStaticMarkup(createElement(ChapterEdge, {
  tree, live, activeId: "one", onOpen: none, onCreate: none, onRename: none, onMove: none, onDuplicate: none, onDelete: none, onOpenOutline: none,
}));

const BOOK = [
  { ...node("act", "act", 0), description: "Leaving home" },
  { ...node("one", "chapter", 0, "act", "body", 100), status: "done" as const, notes: "Check the tides" },
  node("storm", "plot", 0, "one"),
];

describe("outline view", () => {
  it("shows structure, text, status and totals", () => {
    const html = outline(BOOK);
    for (const text of ["Leaving home", "Check the tides", "1 of 1 chapter done, 100 words in the book", "in Chapter 1, one", 'aria-label="Status of Chapter 1, one"']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Open storm");
  });

  it("offers the first items in an empty book", () => {
    expect(outline([])).toContain("Add the first chapter");
  });

  it("draws 300 items", () => {
    const many = Array.from({ length: 30 }, (_, c) => [
      node(`c${c}`, "chapter", c), ...Array.from({ length: 9 }, (_, s) => node(`c${c}s${s}`, "scene", s, `c${c}`)),
    ]).flat();
    expect(outline(many).match(/data-row=/g)).toHaveLength(300);
  });
});

describe("chapter rail", () => {
  it("has no plot points, and reads the status out", () => {
    const html = rail(BOOK);
    expect(html).not.toContain("storm");
    expect(html).toContain('aria-label="Chapter 1, one, 100 words, done"');
    expect(html).toContain('aria-label="Act 1, act, 100 words"');
  });

  it("shows the live count in the open chapter, what it sits in and the book", () => {
    const html = rail(BOOK, BOOK.map((item) => (item.id === "one" ? { ...item, wordCount: 105 } : item)));
    expect(html).toContain('aria-label="Chapter 1, one, 105 words, done"');
    expect(html).toContain('aria-label="Act 1, act, 105 words"');
    expect(html).toMatch(/Chapters<\/h2><p[^>]*>105 words/);
  });
});
