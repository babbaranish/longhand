"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { focusTargetAfter } from "@/components/settings/focus";
import { ApiError, api } from "@/lib/api";
import type { TreeNode } from "@/lib/types";

export function DeletedChapters({ projectId, initial }: { projectId: string; initial: TreeNode[] }) {
  const [nodes, setNodes] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState("");

  async function restore(node: TreeNode, row: HTMLElement | null) {
    setBusyId(node.id);
    setError(null);
    setRestored("");
    const next = focusTargetAfter(row);
    try {
      await api(`/api/nodes/${node.id}`, { method: "PATCH", body: { deleted: false } });
      setNodes(await api<TreeNode[]>(`/api/projects/${projectId}/nodes?deleted=1`));
      setRestored(`Restored ${node.title || "Untitled"}.`);
      next?.focus();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not restore that chapter. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="grid gap-4">
      <p role="status" className="text-sm text-ink-soft">
        {restored}
      </p>
      {nodes.length === 0 ? (
        <p className="text-sm text-ink-soft">Nothing is deleted. Deleted chapters appear here until you restore them.</p>
      ) : (
        <ul className="grid">
          {nodes.map((node) => (
            <li key={node.id} className="flex items-center justify-between gap-4 border-b border-line py-3">
              <span className="min-w-0 break-words text-sm">{node.title || "Untitled"}</span>
              <Button
                variant="quiet"
                size="sm"
                busy={busyId === node.id}
                aria-label={`Restore ${node.title || "Untitled"}`}
                onClick={(event) => void restore(node, event.currentTarget.closest("li"))}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
