import { describe, expect, it } from "vitest";
import { land, planRows, targetsFor, where } from "@/components/outline/rows";
import { INDENT, placeOf } from "@/lib/outline";
import { moveNode } from "@/components/workspace/tree-updates";
import type { TreeNode } from "@/lib/types";
import { node } from "../workspace/book";

const BOOK: TreeNode[] = [
  node("epigraph", "page", 0, null, "front"),
  node("theme", "plot", 0),
  node("act", "act", 0), node("part", "part", 1),
  node("one", "chapter", 0, "act", "body", 100), node("two", "chapter", 1, "act", "body", 200),
  node("storm", "plot", 0, "one"), node("wreck", "plot", 1, "one"),
  node("a", "scene", 0, "one", "body", 30),
  { ...node("three", "chapter", 0, "part", "body", 300), status: "done" },
];
const rows = planRows(BOOK);
const ids = (list: { id: string }[]) => list.map((row) => row.id);
/** The book after a drop, as the outline then shows it. */
const dropped = (id: string, over: string, x = 0, shown = rows) => {
  const place = land(shown, id, over, x)!;
  return ids(planRows(moveNode(BOOK, id, { parentId: place.parentId, section: place.section, index: place.index })));
};

describe("outline rows", () => {
  it("puts plot points right below what they belong to, and leaves pages out", () => {
    expect(ids(rows)).toEqual(["theme", "act", "one", "storm", "wreck", "a", "two", "part", "three"]);
    expect(rows.find((r) => r.id === "storm")).toMatchObject({ home: "Chapter 1, one", depth: 2, index: 0, status: "planned" });
    expect(rows.find((r) => r.id === "theme")!.home).toBeNull();
  });

  it("counts words and finished chapters for acts and parts", () => {
    expect(rows.find((r) => r.id === "act")).toMatchObject({ words: 330, chapters: 2, chaptersDone: 0, status: "drafting" });
    expect(rows.find((r) => r.id === "part")).toMatchObject({ words: 300, chapters: 1, chaptersDone: 1 });
  });

  it("collapses an item with its plot points", () => {
    const shut = planRows(BOOK, new Set(["one"]));
    expect(ids(shut)).toEqual(["theme", "act", "one", "two", "part", "three"]);
    expect(shut.find((r) => r.id === "one")!.expanded).toBe(false);
    expect(ids(planRows(BOOK, new Set(["act"])))).toEqual(["theme", "act", "part", "three"]);
  });

  it("shows items of one status with what they sit in, even when collapsed", () => {
    expect(ids(planRows(BOOK, new Set(["part"]), "done"))).toEqual(["part", "three"]);
    expect(planRows(BOOK, undefined, "revising")).toEqual([]);
  });
});

describe("dropping", () => {
  it("moves a chapter over rows with plot points between them", () => {
    expect(dropped("two", "one")).toEqual(["theme", "act", "two", "one", "storm", "wreck", "a", "part", "three"]);
    expect(dropped("one", "two")).toEqual(["theme", "act", "two", "one", "storm", "wreck", "a", "part", "three"]);
  });

  it("reaches the first and the last place in the book", () => {
    const flat = planRows([node("x", "chapter", 0), node("y", "chapter", 1), node("z", "chapter", 2)]);
    expect(land(flat, "z", "x", 0)).toMatchObject({ parentId: null, index: 0, line: { id: "x", edge: "top" } });
    expect(land(flat, "x", "z", 0)).toMatchObject({ parentId: null, index: 2, line: { id: "z", edge: "bottom" } });
    expect(land(rows, "part", "act", 0)).toMatchObject({ index: 0, line: { id: "act", edge: "top" } });
  });

  it("orders plot points among themselves", () => {
    expect(land(rows, "wreck", "storm", 0)).toMatchObject({ parentId: "one", index: 0, line: { id: "storm", edge: "top" } });
    expect(land(rows, "storm", "wreck", 0)).toMatchObject({ parentId: "one", index: 1, line: { id: "wreck", edge: "bottom" } });
    expect(land(rows, "storm", "storm", 0)).toMatchObject(placeOf(rows.find((r) => r.id === "storm")!));
  });

  it("puts a plot point into the item it is over, after the ones that are there", () => {
    expect(land(rows, "theme", "one", 0)).toMatchObject({ parentId: "one", index: 2, line: { id: "wreck", edge: "bottom" } });
    expect(land(rows, "storm", "two", 0)).toMatchObject({ parentId: "two", index: 0, line: { id: "two", edge: "bottom" } });
    expect(land(rows, "theme", "a", 0)).toMatchObject({ parentId: "one" });
    expect(dropped("theme", "one", 0, planRows(BOOK, new Set(["one"])))).toEqual(["act", "one", "storm", "wreck", "theme", "a", "two", "part", "three"]);
  });

  it("takes a plot point out one level for each step to the left", () => {
    expect(land(rows, "storm", "one", -INDENT)).toMatchObject({ parentId: "act", index: 0 });
    expect(land(rows, "storm", "one", -2 * INDENT)).toMatchObject({ parentId: null, index: 1 });
  });

  it("refuses a scene outside a chapter", () => {
    const book = [node("act", "act", 0), node("one", "chapter", 0, "act"), node("a", "scene", 0, "one")];
    expect(land(planRows(book), "a", "act", 0)).toBeNull();
  });

  it("says where a plot point goes", () => {
    expect(where(rows, "theme", { parentId: "one", section: "body", index: 1 })).toBe("before wreck, in Chapter 1, one");
    expect(where(rows, "storm", { parentId: null, section: "body", index: 0 })).toBe("before theme, with the plot points of the whole book");
    expect(where(rows, "two", { parentId: "act", section: "body", index: 0 })).toBe("before one");
  });
});

describe("Move to", () => {
  it("offers only places that accept the item", () => {
    expect(targetsFor(rows, "a").map((t) => t.parentId)).toEqual(["one", "two", "three"]);
    expect(targetsFor(rows, "act").map((t) => t.parentId)).toEqual([""]);
    expect(targetsFor(rows, "storm").map((t) => t.parentId)).toEqual(["", "act", "one", "two", "part", "three"]);
    const chapter = targetsFor(rows, "two");
    expect(chapter.map((t) => t.parentId)).toEqual(["", "act", "part"]);
    expect(chapter[1].siblings.map((s) => s.id)).toEqual(["one"]);
  });
});
