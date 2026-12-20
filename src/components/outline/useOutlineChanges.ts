"use client";

import { useToast } from "@/components/ui";
import type { NodeEdit, TreeQueue } from "@/components/workspace/tree-queue";
import { insideOf, moveNode, placeNode, putBack, removeNode } from "@/components/workspace/tree-updates";
import { api, ApiError } from "@/lib/api";
import { syncLeftovers } from "@/lib/manuscript/local";
import type { Place } from "@/lib/outline";
import type { NodeKind, TreeNode } from "@/lib/types";
import type { OutlineText } from "./text";

export const NOUN: Record<NodeKind, string> = {
  act: "act", part: "part", chapter: "chapter", scene: "scene", page: "page", plot: "plot point",
};

/** Everything that changes the book's items. Each goes through the queue the chapter list uses, so both show it at once. */
export function useOutlineChanges(projectId: string, queue: TreeQueue, text: OutlineText) {
  const toast = useToast();
  const readTree = () => api<TreeNode[]>(`/api/projects/${projectId}/nodes`);

  /** Says what went wrong. Trying again is in the save status, which keeps it until it has worked. */
  async function attempt<T>(failure: string, change: () => Promise<T>, then?: (answer: T) => void) {
    let answer: T;
    try {
      answer = await change();
    } catch (error) {
      toast(`${failure} ${error instanceof Error ? error.message : "Something went wrong."}`, { tone: "error" });
      // The server knows something we don't, such as a change from another window.
      if (!(error instanceof ApiError && error.code === "offline")) {
        void queue.run({ reads: true, send: readTree, settle: (_, fresh) => fresh }).catch(() => {});
      }
      return;
    }
    then?.(answer);
  }

  const edit = (id: string, fields: NodeEdit, failure: string) => void attempt(failure, () => queue.edit(id, fields));

  function create(kind: NodeKind, place: Partial<Place>, born: (node: TreeNode) => void) {
    const { parentId = null, index } = place;
    void attempt(`The ${NOUN[kind]} was not added.`, () => queue.run({
      send: () => api<TreeNode>(`/api/projects/${projectId}/nodes`, {
        body: { kind, section: "body", parentId, index, projectId, title: "" },
      }),
      settle: (known, node) => placeNode(known, node, node.position),
    }), born);
  }

  function move(id: string, name: string, place: Place) {
    void attempt(`${name} was not moved.`, () => queue.run({
      show: (known) => moveNode(known, id, place),
      send: () => api<TreeNode[]>(`/api/nodes/${id}/move`, { body: place }),
      settle: (_, fresh) => fresh,
    }));
  }

  async function duplicate(id: string, name: string) {
    // The copy is made from what the server has.
    await text.sendAll();
    await attempt(`${name} was not duplicated.`, () => queue.run({
      send: async () => {
        await syncLeftovers();
        return api<TreeNode[]>(`/api/nodes/${id}/duplicate`, { method: "POST" });
      },
      settle: (_, fresh) => fresh,
    }), () => toast(`Duplicated ${name}`));
  }

  async function remove(id: string, name: string) {
    // A deleted item takes no more text, so its last words go first.
    await text.sendAll();
    const tree = queue.getSnapshot();
    const inside = insideOf(tree, id);
    const removed = tree.filter((node) => inside.has(node.id));
    const without = (known: TreeNode[]) => removeNode(known, id);
    await attempt(`${name} was not deleted.`, () => queue.run({
      show: without,
      send: async () => {
        await syncLeftovers();
        return api(`/api/nodes/${id}`, { method: "PATCH", body: { deleted: true } });
      },
      settle: without,
    }), () => toast(`Deleted ${name}`, { action: { label: "Undo", run: () => restore(id, name, removed) } }));
  }

  function restore(id: string, name: string, removed: TreeNode[]) {
    void attempt(`${name} was not brought back.`, () => queue.run({
      show: (known) => putBack(known, removed),
      send: async () => {
        await api(`/api/nodes/${id}`, { method: "PATCH", body: { deleted: false } });
        return readTree().catch(() => null);
      },
      settle: (known, fresh) => fresh ?? putBack(known, removed),
    }));
  }

  return { edit, create, move, duplicate, remove };
}
