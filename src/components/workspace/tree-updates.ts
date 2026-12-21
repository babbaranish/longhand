// What each change makes of the tree, so it can be shown before the server answers. Follows src/server/services/nodes.ts.
import type { Place } from "@/lib/outline";
import { childrenOf, flatten, holdsChapters, siblingsOf } from "@/lib/tree";
import { TEXT_KINDS, type TreeNode } from "@/lib/types";

/** Puts a node at an index among its new siblings, plot points among plot points. Replaces the node when it is already there. */
export function placeNode(tree: TreeNode[], node: TreeNode, index: number): TreeNode[] {
  const others = tree.filter((n) => n.id !== node.id);
  const siblings = siblingsOf(others, node.parentId, node.section, node.kind);
  siblings.splice(index, 0, node);
  const positions = new Map(siblings.map((n, position) => [n.id, position]));
  return [...others, node].map((n) => {
    const position = positions.get(n.id) ?? n.position;
    return position === n.position ? n : { ...n, position };
  });
}

export function moveNode(tree: TreeNode[], id: string, { parentId, section, index }: Place): TreeNode[] {
  const node = tree.find((n) => n.id === id);
  if (!node || (parentId && !tree.some((n) => n.id === parentId))) return tree;
  return placeNode(tree, { ...node, parentId, section }, index);
}

/** The node's id and the ids of everything inside it. */
export function insideOf(tree: TreeNode[], id: string): Set<string> {
  const ids = new Set([id]);
  // A set also visits what is added while it is being walked.
  for (const parent of ids) for (const n of tree) if (n.parentId === parent) ids.add(n.id);
  return ids;
}

export function removeNode(tree: TreeNode[], id: string): TreeNode[] {
  const gone = insideOf(tree, id);
  return tree.filter((n) => !gone.has(n.id));
}

/** Deleting renumbers nothing, so removed nodes still know their place. */
export const putBack = (tree: TreeNode[], removed: TreeNode[]): TreeNode[] =>
  [...tree, ...removed.filter((gone) => !tree.some((n) => n.id === gone.id))];

const hasText = (node: TreeNode) => TEXT_KINDS.includes(node.kind);

/** What to open when a node goes: the next text in its section, else the one before it, else any other. */
export function neighbourOf(tree: TreeNode[], id: string): TreeNode | null {
  const order = flatten(tree);
  const gone = insideOf(tree, id);
  const at = order.findIndex((n) => n.id === id);
  const near = (n: TreeNode) => hasText(n) && !gone.has(n.id) && n.section === order[at]?.section;
  return order.slice(at).find(near) ?? order.slice(0, Math.max(0, at)).findLast(near) ?? firstText(removeNode(tree, id));
}

function firstText(tree: TreeNode[]): TreeNode | null {
  const texts = flatten(tree).filter(hasText);
  return texts.find((n) => n.section === "body") ?? texts[0] ?? null;
}

export function startNode(tree: TreeNode[], asked: string | null, last: string | null): string | null {
  const order = flatten(tree);
  const known = [asked, last].find((id) => order.some((n) => n.id === id));
  return known ?? (firstText(tree) ?? order[0])?.id ?? null;
}

/** The same place "Add chapter" in the chapter list picks: the act or part in use, else the last one. */
export function newChapterParent(tree: TreeNode[], activeId: string | null): string | null {
  const byId = new Map(tree.map((n) => [n.id, n]));
  for (let n = byId.get(activeId ?? ""); n; n = byId.get(n.parentId ?? "")) if (holdsChapters(n.kind)) return n.id;
  const last = childrenOf(tree, null, "body").at(-1);
  return last && holdsChapters(last.kind) ? last.id : null;
}

/** Below the open chapter, or the one the open scene is in. Without one, last in the place above. */
export function newChapterPlace(tree: TreeNode[], activeId: string | null): { parentId: string | null; index?: number } {
  let node = tree.find(({ id }) => id === activeId);
  while (node && node.kind !== "chapter") node = tree.find(({ id }) => id === node!.parentId);
  if (node?.section !== "body") return { parentId: newChapterParent(tree, activeId) };
  return { parentId: node.parentId, index: childrenOf(tree, node.parentId, "body").indexOf(node) + 1 };
}
