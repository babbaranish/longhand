import { TEXT_KINDS, type NodeKind, type Section, type TreeNode } from "@/lib/types";

export const node = (
  id: string, kind: NodeKind, position: number, parentId: string | null = null, section: Section = "body", wordCount = 0,
): TreeNode => ({ id, projectId: "book", parentId, section, kind, title: id, description: "", notes: "", status: null, documentId: TEXT_KINDS.includes(kind) ? id : null, position, wordCount, updatedAt: "" });

/** Epigraph; The Quay (one, two with scenes a and b); The Light (three); About. */
export const BOOK: TreeNode[] = [
  node("epigraph", "page", 0, null, "front"),
  node("quay", "part", 0), node("light", "part", 1),
  node("one", "chapter", 0, "quay", "body", 100), node("two", "chapter", 1, "quay", "body", 200),
  node("a", "scene", 0, "two", "body", 30), node("b", "scene", 1, "two", "body", 40),
  node("three", "chapter", 0, "light", "body", 300),
  node("about", "page", 0, null, "back"),
];
