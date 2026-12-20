import { describe, expect, it } from "vitest";
import { canPlace, childrenOf, flatten } from "@/lib/tree";
import type { NodeKind, Section, TreeNode } from "@/lib/types";

describe("canPlace", () => {
  const cases: [NodeKind, NodeKind | null, Section, boolean][] = [
    ["page", null, "front", true],
    ["page", null, "back", true],
    ["page", "part", "front", false],
    ["chapter", null, "front", false],
    ["part", null, "front", false],
    ["page", null, "body", false],
    ["part", null, "body", true],
    ["part", "part", "body", false],
    ["chapter", null, "body", true],
    ["chapter", "part", "body", true],
    ["chapter", "chapter", "body", false],
    ["chapter", "part", "front", false],
    ["scene", "chapter", "body", true],
    ["scene", null, "body", false],
    ["scene", "part", "body", false],
    ["scene", "scene", "body", false],
    ["page", "chapter", "body", false],
  ];

  it.each(cases)("%s under %s in %s is %s", (kind, parent, section, allowed) => {
    expect(canPlace(kind, parent, section)).toBe(allowed);
  });
});

function node(id: string, parentId: string | null, section: Section, position: number): TreeNode {
  return {
    id,
    projectId: "p",
    parentId,
    section,
    kind: "page",
    title: id,
    description: "",
    position,
    wordCount: 0,
    updatedAt: "2026-12-20T00:00:00.000Z",
  };
}

describe("flatten and childrenOf", () => {
  // Deliberately shuffled, to prove the order comes from position and section, not input order.
  const tree: TreeNode[] = [
    node("back-1", null, "back", 0),
    node("c2", "part-1", "body", 1),
    node("front-2", null, "front", 1),
    node("part-2", null, "body", 1),
    node("c1", "part-1", "body", 0),
    node("front-1", null, "front", 0),
    node("part-1", null, "body", 0),
    node("s1", "c1", "body", 0),
  ];

  it("lists front, then body depth first, then back", () => {
    expect(flatten(tree).map((n) => n.id)).toEqual([
      "front-1", "front-2", "part-1", "c1", "s1", "c2", "part-2", "back-1",
    ]);
  });

  it("returns the children of a parent in position order within a section", () => {
    expect(childrenOf(tree, "part-1", "body").map((n) => n.id)).toEqual(["c1", "c2"]);
    expect(childrenOf(tree, null, "body").map((n) => n.id)).toEqual(["part-1", "part-2"]);
    expect(childrenOf(tree, null, "front").map((n) => n.id)).toEqual(["front-1", "front-2"]);
  });

  it("returns nothing when the section does not match", () => {
    expect(childrenOf(tree, "part-1", "back")).toEqual([]);
  });

  it("returns an empty list for an empty tree", () => {
    expect(flatten([])).toEqual([]);
  });
});
