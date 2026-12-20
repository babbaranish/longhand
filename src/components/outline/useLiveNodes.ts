"use client";

import { useMemo, useSyncExternalStore } from "react";
import { sessions } from "@/lib/manuscript/browser";
import type { TreeNode } from "@/lib/types";

const onCounts = (onChange: () => void) => sessions().onCounts(onChange);

/** The book's items, with the count of every open primary draft as it is now, as in the chapter list beside the outline. */
export function useLiveNodes(nodes: TreeNode[]): TreeNode[] {
  // As text, because a snapshot must be the same value while nothing has changed.
  const counts = useSyncExternalStore(
    onCounts,
    () => nodes.map(({ documentId, wordCount }) => (documentId && sessions().stats(documentId)?.words) ?? wordCount).join(),
    () => nodes.map((node) => node.wordCount).join(),
  );
  return useMemo(() => {
    const words = counts.split(",").map(Number);
    return nodes.every((node, i) => node.wordCount === words[i]) ? nodes : nodes.map((node, i) => ({ ...node, wordCount: words[i] }));
  }, [nodes, counts]);
}
