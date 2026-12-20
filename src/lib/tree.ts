// Pure tree helpers, shared by the server and the chapter edge. Keep free of runtime imports from the server.
import type { NodeKind, Section, TreeNode } from "./types";

/** Front and back hold only pages. In the body: part > chapter > scene. `parentKind` is null at top level. */
export function canPlace(kind: NodeKind, parentKind: NodeKind | null, section: Section): boolean {
  if (section !== "body") return kind === "page" && parentKind === null;
  if (kind === "part") return parentKind === null;
  if (kind === "chapter") return parentKind === null || parentKind === "part";
  if (kind === "scene") return parentKind === "chapter";
  return false;
}

/** Direct children of a parent (null for top level) within one section, in position order. */
export function childrenOf(tree: TreeNode[], parentId: string | null, section: Section): TreeNode[] {
  return tree
    .filter((n) => n.parentId === parentId && n.section === section)
    .sort((a, b) => a.position - b.position);
}

/** Reading order: front matter, body depth first, back matter. */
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
