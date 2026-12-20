import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChapterEdge } from "@/components/chapters/ChapterEdge";
import { blockOf, fullOutline, hasLeft, INDENT, leafScale, outline, steadyScale, project, samePlace, placeOf, plotLabel, shownStatus, spokenName, spokenPlace, step } from "@/lib/outline";
import { canPlace } from "@/lib/tree";
import type { NodeKind, Section, TreeNode } from "@/lib/types";

const node = (
  id: string, kind: NodeKind, parentId: string | null, position: number, wordCount = 0,
  section: Section = "body", title = id.toUpperCase(),
): TreeNode => ({
  id, projectId: "p", parentId, section, kind, title, description: "", notes: "", status: null, documentId: id, position, wordCount, updatedAt: "",
});

// Front: f1 f2 | c0 | Part p1: c1 (s1 s2), c2 | Part p2: c3 | Part p3 (empty) | Back: b1
const book = [
  node("f1", "page", null, 1, 10, "front"), node("f2", "page", null, 2, 0, "front"),
  node("c0", "chapter", null, 1, 500),
  node("p1", "part", null, 2), node("c1", "chapter", "p1", 1, 100), node("s1", "scene", "c1", 1, 600),
  node("s2", "scene", "c1", 2, 300), node("c2", "chapter", "p1", 2, 3, "body", "  "),
  node("p2", "part", null, 3), node("c3", "chapter", "p2", 1),
  node("p3", "part", null, 4),
  node("b1", "page", null, 1, 0, "back"),
];
const rows = outline(book);
const row = (id: string, from = rows) => from.find((r) => r.id === id)!;
const land = (id: string, over: string, offset = 0, from = rows) => {
  const l = project(from, id, over, offset);
  return l && [l.parentId, l.section, l.index];
};

describe("outline", () => {
  it("lists the book in reading order between its two section headings", () => {
    expect(rows.map((r) => `${r.depth}${r.id}`)).toEqual([
      "0section:front", "1f1", "1f2", "0c0", "0p1", "1c1", "2s1", "2s2", "1c2", "0p2", "1c3", "0p3", "0section:back", "1b1",
    ]);
  });

  it("hides everything inside a collapsed row, at any depth, and keeps counting", () => {
    const shut = outline(book, new Set(["p1", "c1", "section:front"]));
    expect(shut.map((r) => r.id)).toEqual(["section:front", "c0", "p1", "p2", "c3", "p3", "section:back", "b1"]);
    expect(row("c3", shut).number).toBe(4);
    expect(row("p1", shut)).toMatchObject({ expanded: false, childCount: 2, words: 1003 });
    expect(row("p3", shut).expanded).toBeNull();
  });

  it("numbers chapters across the book and names the untitled ones", () => {
    expect(["c0", "c1", "c2", "c3"].map((id) => row(id).number)).toEqual([1, 2, 3, 4]);
    expect(row("c2").label).toBe("Chapter 3");
    expect(spokenName(row("c2"))).toBe("Chapter 3");
    expect(spokenName(row("c1"))).toBe("Chapter 2, C1");
  });

  it("measures a small book against its longest chapter, scenes included", () => {
    expect(row("c1")).toMatchObject({ words: 1000, bar: 1 });
    expect(row("c0").bar).toBe(0.5);
    expect(row("s2").bar).toBe(0.3);
    expect(row("c2").bar).toBe(0.15);
    expect(row("c3").bar).toBe(0);
    expect(row("p1")).toMatchObject({ words: 1003, bar: null });
    expect(outline([node("x", "chapter", null, 1)]).find((r) => r.id === "x")!.bar).toBe(0);
  });

  it("reports each row's place in its level", () => {
    expect(row("section:front")).toMatchObject({ position: 1, setSize: 6 });
    expect(row("c0")).toMatchObject({ position: 2, setSize: 6, index: 0 });
    expect(row("section:back")).toMatchObject({ position: 6, setSize: 6 });
    expect(row("c2")).toMatchObject({ position: 2, setSize: 2 });
  });
});

describe("leaf scale", () => {
  const chapters = (...words: number[]) => words.map((w, i) => node(`c${i}`, "chapter", null, i, w));
  const bars = (tree: TreeNode[]) => outline(tree).filter((r) => r.kind === "chapter").map((r) => r.bar!);

  it("keeps the contour of 300 chapters when one is enormous, and shows that one at full width", () => {
    const words = Array.from({ length: 300 }, (_, i) => 1500 + (i % 7) * 400);
    words[150] = 20_000;
    const result = bars(chapters(...words));
    expect(result[150]).toBe(1);
    expect(Math.min(...result)).toBeGreaterThan(0.3);
    expect(new Set(result.filter((_, i) => i !== 150)).size).toBe(7);
  });

  it("ignores one enormous chapter in a short book too, from five written chapters on", () => {
    expect(bars(chapters(3000, 3000, 20_000, 3000, 3000))).toEqual([0.67, 0.67, 1, 0.67, 0.67]);
  });

  it("measures fewer than five written chapters against the longest, not counting empty ones", () => {
    expect(bars(chapters(800))).toEqual([1]);
    expect(bars(chapters(5000, 2500, 0, 0, 0, 0))).toEqual([1, 0.5, 0, 0, 0, 0]);
    expect(leafScale(outline([]))).toBe(1);
  });

  it("is not dragged down by chapters that are still empty", () => {
    expect(leafScale(outline(chapters(0, 0, 0, 0, 0, 0, 0, 2000, 2000, 2000, 2000, 2000)))).toBe(3000);
  });

  it("holds still until the scale has moved by more than a tenth", () => {
    expect(steadyScale(1000, 1100)).toBe(1000);
    expect(steadyScale(1000, 900)).toBe(1000);
    expect(steadyScale(1000, 1101)).toBe(1101);
    expect(steadyScale(1000, 899)).toBe(899);
  });

  it("changes only the typed chapter while the scale holds", () => {
    const words = [3000, 2000, 4000, 2500, 3500, 1000];
    const before = outline(chapters(...words));
    const scale = leafScale(before);
    const typed = chapters(...words.with(3, 2600));
    expect(leafScale(outline(typed))).not.toBe(scale);
    expect(steadyScale(scale, leafScale(outline(typed)))).toBe(scale);
    const after = outline(typed, new Set(), scale);
    expect(after.filter((r, i) => r.bar !== before[i].bar).map((r) => r.id)).toEqual(["c3"]);
  });
});

describe("project", () => {
  it("lands below a row when dragged down and above it when dragged up", () => {
    expect(land("s1", "s2")).toEqual(["c1", "body", 1]);
    expect(land("s2", "s1")).toEqual(["c1", "body", 0]);
    expect(land("c2", "c1")).toEqual(["p1", "body", 0]);
  });

  it("uses the sideways offset where a chapter could end a part or follow it", () => {
    expect(land("c1", "c2")).toEqual(["p1", "body", 1]);
    expect(land("c1", "c2", -INDENT)).toEqual([null, "body", 2]);
    expect(land("c2", "c2", -INDENT)).toEqual([null, "body", 2]);
    expect(land("c0", "p3")).toEqual([null, "body", 3]);
    expect(land("c0", "p3", INDENT)).toEqual(["p3", "body", 0]);
  });

  it("appends inside a collapsed part or chapter", () => {
    const shut = outline(book, new Set(["p1", "c1"]));
    expect(land("c0", "p1", INDENT, shut)).toEqual(["p1", "body", 2]);
    expect(land("c0", "p1", 0, shut)).toEqual([null, "body", 1]);
  });

  it("slides past what the row cannot go inside", () => {
    expect(land("c0", "s1")).toEqual(["p1", "body", 1]);
    expect(land("p2", "s1")).toEqual([null, "body", 1]);
    expect(land("p2", "s2")).toEqual([null, "body", 2]);
    expect(land("p1", "c3")).toEqual([null, "body", 2]);
  });

  it("drops a chapter on either side of a chapter with scenes, whichever end is nearer", () => {
    // a, b (with two scenes), c, d
    const flat = outline([
      node("a", "chapter", null, 1), node("b", "chapter", null, 2), node("b1", "scene", "b", 1), node("b2", "scene", "b", 2),
      node("c", "chapter", null, 3), node("d", "chapter", null, 4),
    ]);
    const upFromD = ["c", "b2", "b1", "b", "a"].map((over) => project(flat, "d", over, 0)!);
    expect(upFromD.map((l) => l.index)).toEqual([2, 2, 1, 1, 0]);
    expect(upFromD[1].line).toEqual({ id: "b2", edge: "bottom" });
    expect(upFromD[2].line).toEqual({ id: "a", edge: "bottom" });
    const downFromA = ["b", "b1", "b2", "c", "d"].map((over) => project(flat, "a", over, 0)!.index);
    expect(downFromA).toEqual([0, 1, 1, 2, 3]);
  });

  it("puts scenes in chapters only", () => {
    expect(land("s1", "c2")).toEqual(["c2", "body", 0]);
    expect(land("s1", "c1")).toEqual(["c0", "body", 0]);
    expect(land("s1", "p3")).toBeNull();
    const noPrologue = outline(book.filter((n) => n.id !== "c0"));
    expect(land("s1", "p1", 0, noPrologue)).toBeNull();
    // Nothing is above the first chapter, so a scene dragged up to it goes into it.
    expect(land("s2", "c1", 0, noPrologue)).toEqual(["c1", "body", 0]);
  });

  it("keeps pages in front and back, and everything else in the body", () => {
    expect(land("f1", "b1")).toEqual([null, "back", 1]);
    expect(land("f1", "section:back")).toEqual([null, "back", 0]);
    expect(land("b1", "f2")).toEqual([null, "front", 2]);
    expect(land("b1", "section:front")).toEqual([null, "front", 0]);
    expect(land("f2", "f1")).toEqual([null, "front", 0]);
    expect(land("f1", "c0")).toBeNull();
    expect(land("c0", "f1")).toBeNull();
    expect(land("c3", "b1")).toBeNull();
    expect(land("section:front", "c0")).toBeNull();
  });

  it("treats a row over itself or its own contents as staying put", () => {
    for (const over of ["c1", "s1"]) expect(samePlace(project(rows, "c1", over, 0), placeOf(row("c1")))).toBe(true);
    expect(land("p1", "c2")).toEqual([null, "body", 1]);
  });

  it("says where to draw the line", () => {
    expect(project(rows, "c3", "c0", 0)).toMatchObject({ index: 0, depth: 0, line: { id: "c0", edge: "top" } });
    expect(project(rows, "c1", "c2", 0)).toMatchObject({ depth: 1, line: { id: "c2", edge: "bottom" } });
  });

  it("always lands on a place canPlace allows, whatever is dragged where", () => {
    for (const a of rows) for (const o of rows) for (const x of [-40, 0, 40]) {
      const l = project(rows, a.id, o.id, x);
      if (!l) continue;
      const siblings = rows.filter((r) => r.kind !== "section" && r.id !== a.id && samePlace(
        { ...placeOf(r), index: 0 }, { parentId: l.parentId, section: l.section, index: 0 }));
      expect(l.index).toBeLessThanOrEqual(siblings.length);
      expect(canPlace(a.kind as NodeKind, book.find((n) => n.id === l.parentId)?.kind ?? null, l.section)).toBe(true);
      expect(blockOf(rows, a.id).map((r) => r.id)).not.toContain(l.parentId);
    }
  });
});

describe("hasLeft", () => {
  const start = placeOf(row("c1"));
  const follow = (...seen: Parameters<typeof hasLeft>[2][]) => {
    let left = false;
    return seen.map((landing) => (left = hasLeft(left, start, landing)));
  };
  it("stays quiet while a picked up row has not gone anywhere, so the pick up is heard", () => {
    expect(follow(undefined, start, { ...start })).toEqual([false, false, false]);
  });
  it("speaks from the first change on, including a place it cannot go and the way back", () => {
    expect(follow(start, { ...start, index: 1 }, start)).toEqual([false, true, true]);
    expect(follow(undefined, null, start)).toEqual([false, true, true]);
  });
});

describe("step", () => {
  const go = (id: string, by: -1 | 1) => {
    const p = step(rows, id, by);
    return p && [p.parentId, p.section, p.index];
  };
  it("swaps with a neighbour, then crosses into the next chapter or part", () => {
    expect(go("s1", 1)).toEqual(["c1", "body", 1]);
    expect(go("s2", 1)).toEqual(["c2", "body", 0]);
    expect(go("s1", -1)).toEqual(["c0", "body", 0]);
    expect(go("c2", 1)).toEqual(["p2", "body", 0]);
    expect(go("c3", -1)).toEqual(["p1", "body", 2]);
    expect(go("c1", -1)).toEqual([null, "body", 1]);
  });
  it("stops at the ends", () => {
    expect(go("c0", -1)).toBeNull();
    expect(go("p3", 1)).toBeNull();
    expect(go("f2", 1)).toBeNull();
    expect(go("b1", -1)).toBeNull();
  });
});

describe("spokenPlace", () => {
  const say = (id: string, parentId: string | null, index: number, section: Section = "body") =>
    spokenPlace(rows, id, { parentId, section, index });
  it("names the neighbour, and the parent when it changes", () => {
    expect(say("c2", "p1", 0)).toBe("before C1");
    expect(say("s1", "c1", 1)).toBe("after S2");
    expect(say("c0", "p1", 2)).toBe("after Chapter 3, in P1");
    expect(say("c0", "p3", 0)).toBe("in P3");
    expect(say("c1", null, 0)).toBe("before C0, outside any part");
    expect(say("f1", null, 0, "back")).toBe("before B1, in the back matter");
  });
});

describe("ChapterEdge", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(ChapterEdge, {
    tree: book, activeId: "c2", onOpen: noop, onCreate: noop, onRename: noop, onMove: noop, onDuplicate: noop, onDelete: noop,
  }));
  const items = html.match(/<div role="treeitem"[^>]*>/g) ?? [];

  it("tells a screen reader each row's name, words, level and place", () => {
    expect(items).toHaveLength(rows.length);
    const c1 = items.find((item) => item.includes('data-row="c1"'));
    for (const part of ['aria-label="Chapter 2, C1, 1,000 words"', 'aria-level="2"', 'aria-posinset="1"', 'aria-setsize="2"', 'aria-expanded="true"']) {
      expect(c1).toContain(part);
    }
  });

  it("keeps the count out of sight until hover or focus, and one leaf per chapter, scene and page", () => {
    expect(html.match(/ data-actions="/g)).toHaveLength(rows.filter((r) => r.kind !== "section").length);
    expect(html.match(/duration-180/g)).toHaveLength(rows.filter((r) => r.bar !== null).length);
  });

  it("is one tab stop, on the open chapter", () => {
    const stops = items.filter((item) => item.includes('tabindex="0"'));
    expect(stops).toHaveLength(1);
    expect(stops[0]).toContain('aria-label="Chapter 3, 3 words"');
    expect(stops[0]).toContain('aria-selected="true"');
  });
});

// Act a1: x1 (done), x2 (scene y1) | c0 | Act a2: x3 | Part p1: x4. Plot points: two loose, one in a1, one in x2.
const acts = [
  node("a1", "act", null, 0, 0, "body", ""), { ...node("x1", "chapter", "a1", 0, 100), status: "done" as const },
  node("x2", "chapter", "a1", 1), node("y1", "scene", "x2", 0, 50),
  node("c0", "chapter", null, 1), node("a2", "act", null, 2, 0, "body", ""), node("x3", "chapter", "a2", 0, 10),
  node("p1", "part", null, 3, 0, "body", ""), { ...node("x4", "chapter", "p1", 0), status: "done" as const },
  node("twist", "plot", null, 1), node("hook", "plot", null, 0), node("turn", "plot", "a1", 0), node("clue", "plot", "x2", 0, 0, "body", " "),
  node("f1", "page", null, 0, 7, "front"),
];

describe("acts and plot points", () => {
  const rail = outline(acts);

  it("treats acts like parts, each with their own numbers, and leaves plot points out", () => {
    expect(rail.filter((r) => r.kind !== "section").map((r) => [r.id, r.number, r.index])).toEqual([
      ["f1", null, 0], ["a1", 1, 0], ["x1", 1, 0], ["x2", 2, 1], ["y1", 1, 0], ["c0", 3, 1], ["a2", 2, 2], ["x3", 4, 0], ["p1", 1, 3], ["x4", 5, 0],
    ]);
    expect(row("a1", rail)).toMatchObject({ label: "Act 1", bar: null, childCount: 2 });
    expect(row("p1", rail).label).toBe("Part 1");
    expect(row("x2", rail).childCount).toBe(1);
  });

  it("lets a chapter step and be dragged through acts and parts", () => {
    expect(step(rail, "x2", 1)).toEqual({ parentId: null, section: "body", index: 1 });
    expect(step(rail, "x3", 1)).toEqual({ parentId: "p1", section: "body", index: 0 });
    expect(step(rail, "x4", -1)).toEqual({ parentId: "a2", section: "body", index: 1 });
    expect(land("x4", "x3", 0, rail)).toEqual(["a2", "body", 0]);
    expect(land("a2", "c0", 0, rail)).toEqual([null, "body", 1]);
    expect(spokenPlace(rail, "x1", { parentId: null, section: "body", index: 0 })).toBe("before Act 1, outside any act or part");
  });

  it("adds plot points, status and totals in the full outline", () => {
    const full = fullOutline(acts);
    const ids = (nodes: { id: string }[]) => nodes.map((n) => n.id);
    expect([ids(full.body), ids(full.front), ids(full.plots)]).toEqual([["a1", "c0", "a2", "p1"], ["f1"], ["hook", "twist"]]);
    const [a1] = full.body;
    expect(a1).toMatchObject({ label: "Act 1", words: 150, chapters: 2, chaptersDone: 1, status: "drafting" });
    expect([ids(a1.plots), ids(a1.children), ids(a1.children[1].plots)]).toEqual([["turn"], ["x1", "x2"], ["clue"]]);
    expect(a1.children[1]).toMatchObject({ words: 50, status: "drafting", chapters: 1, chaptersDone: 0 });
    expect(full.totals).toEqual({ words: 160, chapters: 5, chaptersDone: 2 });
    expect(plotLabel(a1.children[1].plots[0])).toBe("Untitled plot point");
  });

  it("shows the status that was set, else one from the words", () => {
    expect(shownStatus({ status: null, wordCount: 0 })).toBe("planned");
    expect(shownStatus({ status: null, wordCount: 3 })).toBe("drafting");
    expect(shownStatus({ status: "revising", wordCount: 0 })).toBe("revising");
  });
});
