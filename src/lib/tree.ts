// Pure tree helpers, shared by the server and the chapter edge. Keep free of runtime imports from the server.
import type { NodeKind, Section, TreeNode } from "./types";

/** Acts and parts: the two kinds that hold chapters. They follow the same rules everywhere. */
export const holdsChapters = (kind: string | null | undefined) => kind === "act" || kind === "part";

/**
 * Front and back hold only pages. In the body: act or part > chapter > scene. A plot point goes anywhere in the body but
 * in a scene or another plot point. `parentKind` is null at top level.
 */
export function canPlace(kind: NodeKind, parentKind: NodeKind | null, section: Section): boolean {
  if (section !== "body") return kind === "page" && parentKind === null;
  if (holdsChapters(kind)) return parentKind === null;
  if (kind === "chapter") return parentKind === null || holdsChapters(parentKind);
  if (kind === "scene") return parentKind === "chapter";
  if (kind === "plot") return parentKind === null || holdsChapters(parentKind) || parentKind === "chapter";
  return false;
}

/**
 * The nodes that share one order with a node of this kind in this place. An index for create or move always counts in
 * this list, on the server and in the browser: plot points among plot points, everything else without them.
 */
export function siblingsOf<T extends Pick<TreeNode, "parentId" | "section" | "kind" | "position">>(
  nodes: T[], parentId: string | null, section: Section, kind: NodeKind,
): T[] {
  return nodes
    .filter((n) => n.parentId === parentId && n.section === section && (n.kind === "plot") === (kind === "plot"))
    .sort((a, b) => a.position - b.position);
}

/** Direct children of a parent (null for top level) within one section, in position order. Without plot points. */
export function childrenOf(tree: TreeNode[], parentId: string | null, section: Section): TreeNode[] {
  return siblingsOf(tree, parentId, section, "chapter");
}

/** The plot points directly in an act, part or chapter (null for the top level of the body), in their own order. */
export function plotsOf(tree: TreeNode[], parentId: string | null): TreeNode[] {
  return siblingsOf(tree, parentId, "body", "plot");
}

/** Reading order: front matter, body depth first, back matter. Without plot points. */
export function flatten(tree: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (parentId: string | null, section: Section) => {
    for (const node of childrenOf(tree, parentId, section)) {
      out.push(node);
      walk(node.id, section);
    }
  };
  for (const section of ["front", "body", "back"] as const) walk(null, section);
  return out;
}
