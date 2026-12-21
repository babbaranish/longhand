import { describe, expect, it } from "vitest";
import { insideOf, moveNode, neighbourOf, newChapterParent, newChapterPlace, placeNode, putBack, removeNode, startNode } from "@/components/workspace/tree-updates";
import { flatten, plotsOf } from "@/lib/tree";
import type { TreeNode } from "@/lib/types";
import { BOOK, node } from "./book";

const order = (tree: TreeNode[]) => flatten(tree).map((n) => n.id).join(" ");

describe("changing the tree", () => {
  it("puts a new row where the server placed it and shifts the rows after it", () => {
    expect(order(placeNode(BOOK, node("new", "chapter", 1, "quay"), 1))).toBe("epigraph quay one new two a b light three about");
  });

  it("moves a chapter with its scenes into another part", () => {
    const tree = moveNode(BOOK, "two", { parentId: "light", section: "body", index: 0 });
    expect(order(tree)).toBe("epigraph quay one light two a b three about");
  });

  it("counts the index without the moved row", () => {
    expect(order(moveNode(BOOK, "one", { parentId: "quay", section: "body", index: 1 }))).toBe("epigraph quay two a b one light three about");
  });

  it("leaves the tree alone when the row or its new parent is gone", () => {
    expect(moveNode(BOOK, "gone", { parentId: null, section: "body", index: 0 })).toBe(BOOK);
    expect(moveNode(BOOK, "one", { parentId: "gone", section: "body", index: 0 })).toBe(BOOK);
  });

  it("counts plot points and text apart", () => {
    const tree = [
      node("one", "chapter", 0), node("two", "chapter", 1), node("act", "act", 2),
      node("p", "plot", 0), node("q", "plot", 1), node("r", "plot", 0, "act"),
    ];
    const plots = (of: TreeNode[], parentId: string | null) => plotsOf(of, parentId).map((n) => n.id);
    const swapped = moveNode(tree, "q", { parentId: null, section: "body", index: 0 });
    expect([plots(swapped, null), order(swapped)]).toEqual([["q", "p"], "one two act"]);
    const inside = moveNode(tree, "p", { parentId: "act", section: "body", index: 1 });
    expect([plots(inside, null), plots(inside, "act")]).toEqual([["q"], ["r", "p"]]);
    const chapter = moveNode(tree, "two", { parentId: null, section: "body", index: 0 });
    expect([plots(chapter, null), order(chapter)]).toEqual([["p", "q"], "two one act"]);
  });

  it("removes a row with everything inside, and puts it back where it was", () => {
    const without = removeNode(BOOK, "quay");
    expect(order(without)).toBe("epigraph light three about");
    const removed = BOOK.filter((n) => insideOf(BOOK, "quay").has(n.id));
    expect(order(putBack(without, removed))).toBe(order(BOOK));
    expect(putBack(BOOK, removed)).toHaveLength(BOOK.length);
  });
});

describe("choosing what to open", () => {
  it("opens the next text after a deleted one, skipping parts", () => {
    expect(neighbourOf(BOOK, "one")?.id).toBe("two");
    expect(neighbourOf(BOOK, "two")?.id).toBe("three");
    expect(neighbourOf(BOOK, "quay")?.id).toBe("three");
  });

  it("goes back at the end of the body instead of on to the back pages", () => {
    expect(neighbourOf(BOOK, "three")?.id).toBe("b");
  });

  it("opens a chapter when the last page of a section goes, and nothing when nothing is left", () => {
    expect(neighbourOf(BOOK, "epigraph")?.id).toBe("one");
    expect(neighbourOf([node("only", "chapter", 0)], "only")).toBeNull();
  });

  it("starts with the chapter asked for, then the last one opened, then the first chapter", () => {
    expect(startNode(BOOK, "three", "two")).toBe("three");
    expect(startNode(BOOK, "gone", "two")).toBe("two");
    expect(startNode(BOOK, null, "gone")).toBe("one");
    expect(startNode([node("part", "part", 0)], null, null)).toBe("part");
    expect(startNode([], null, null)).toBeNull();
  });

  it("adds a new chapter to the part being written in, or else to the last part", () => {
    expect(newChapterParent(BOOK, "a")).toBe("quay");
    expect(newChapterParent(BOOK, "light")).toBe("light");
    expect(newChapterParent(BOOK, "epigraph")).toBe("light");
    expect(newChapterParent([node("loose", "chapter", 0)], "loose")).toBeNull();
  });

  it("adds a new chapter to an act just as to a part", () => {
    const tree = [node("act", "act", 0), node("in", "chapter", 0, "act"), node("idea", "plot", 5)];
    expect(newChapterParent(tree, "in")).toBe("act");
    expect(newChapterParent(tree, null)).toBe("act");
  });

  it("adds a new chapter below the open one, or below the one the open scene is in", () => {
    const tree = [
      node("part", "part", 0), node("one", "chapter", 0, "part"), node("scene", "scene", 0, "one"), node("two", "chapter", 1, "part"),
      node("last", "chapter", 1),
    ];
    expect(newChapterPlace(tree, "one")).toEqual({ parentId: "part", index: 1 });
    expect(newChapterPlace(tree, "scene")).toEqual({ parentId: "part", index: 1 });
    expect(newChapterPlace(tree, "last")).toEqual({ parentId: null, index: 2 });
    expect(newChapterPlace(tree, "part")).toEqual({ parentId: "part" });
    expect(newChapterPlace(BOOK, "epigraph")).toEqual({ parentId: "light" });
    expect(newChapterPlace(BOOK, null)).toEqual({ parentId: "light" });
  });

  it("never opens an act or a plot point by itself", () => {
    const tree = [node("idea", "plot", 0), node("act", "act", 0), node("hint", "plot", 0, "act"), node("in", "chapter", 0, "act")];
    expect(startNode(tree, "idea", "hint")).toBe("in");
    expect(startNode([node("idea", "plot", 0)], null, null)).toBeNull();
    expect(neighbourOf([...tree, node("next", "act", 1), node("far", "chapter", 0, "next")], "in")?.id).toBe("far");
    expect(neighbourOf(tree, "in")).toBeNull();
  });
});
