"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button, Field, Input } from "@/components/ui";
import { restoreEntry, type EntryList } from "@/components/entries/entry-store";
import { api } from "@/lib/api";
import { entryNeedsAttention, errorMessage, subscribeEntryDrafts } from "@/lib/entry-draft";
import { flatten } from "@/lib/tree";
import type { Entry, EntryKind, NodeKind, TreeNode } from "@/lib/types";

/** Shown in a list row when its text is not saved yet, so the writer finds it without opening every entry. */
export function UnsavedMark({ id }: { id: string }) {
  const unsaved = useSyncExternalStore(subscribeEntryDrafts, () => entryNeedsAttention(id), () => false);
  return unsaved ? <span className="text-sm text-danger">Not saved yet</span> : null;
}

const LINK_LABEL: Partial<Record<NodeKind, string>> = { chapter: "Chapter", scene: "Scene", page: "Page" };

/** What an entry can be linked to, in reading order: only what holds text. */
export const linkable = (nodes: TreeNode[]): TreeNode[] => flatten(nodes).filter((node) => LINK_LABEL[node.kind]);

/** Chapters and scenes an entry appears in. The parent saves `nodeIds`. */
export function EntryLinks({
  id,
  nodes,
  nodeIds,
  error,
  onChange,
}: {
  /** for the button that opens the list of chapters */
  id: string;
  nodes: TreeNode[];
  nodeIds: string[];
  error?: string;
  onChange: (nodeIds: string[]) => void;
}) {
  const labelId = useId();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const all = linkable(nodes);
  const linked = all.filter((node) => nodeIds.includes(node.id));
  const needle = query.trim().toLowerCase();
  const matches = all.filter((node) => node.title.toLowerCase().includes(needle));

  const toggle = (nodeId: string) =>
    onChange(nodeIds.includes(nodeId) ? nodeIds.filter((other) => other !== nodeId) : [...nodeIds, nodeId]);

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p id={labelId} className="text-sm font-medium text-ink">Linked chapters</p>
        <Button id={id} variant="quiet" size="sm" aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
          {adding ? "Close the list" : "Add chapter"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {linked.length === 0 && !adding && <p className="text-sm text-ink-soft">Not linked to a chapter yet.</p>}
      {linked.length > 0 && (
        <ul>
          {linked.map((node) => (
            <li key={node.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
              <span className="min-w-0 truncate font-serif text-ink">{node.title || "Untitled"}</span>
              <Button variant="quiet" size="sm" aria-label={`Remove ${node.title || "Untitled"}`} onClick={() => toggle(node.id)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div className="flex flex-col gap-2">
          <Field label="Search chapters">
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </Field>
          <ul className="max-h-72 overflow-y-auto">
            {matches.map((node) => (
              <li key={node.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line">
                  <input
                    type="checkbox"
                    className="size-4 accent-ink"
                    checked={nodeIds.includes(node.id)}
                    onChange={() => toggle(node.id)}
                  />
                  <span className="min-w-0 flex-1 truncate font-serif text-ink">{node.title || "Untitled"}</span>
                  <span className="text-sm text-ink-soft">{LINK_LABEL[node.kind]}</span>
                </label>
              </li>
            ))}
          </ul>
          {matches.length === 0 && <p className="text-sm text-ink-soft">No chapters match the search.</p>}
        </div>
      )}
    </div>
  );
}

/** Deleted notes or characters, folded at the bottom of a list. Restore puts one back. */
export function DeletedEntries({
  projectId,
  kind,
  list,
}: {
  projectId: string;
  kind: EntryKind;
  list: EntryList;
}) {
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const key = `${projectId}:${kind}:${reload}`;
  const [state, setState] = useState<{ key: string; entries: Entry[]; error: string | null }>({
    key: "",
    entries: [],
    error: null,
  });
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api<Entry[]>(`/api/entries?projectId=${projectId}&kind=${kind}&deleted=1`, { signal: controller.signal })
      .then((entries) => setState({ key, entries, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ key, entries: [], error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [open, key, projectId, kind]);

  const loaded = state.key === key;

  const restore = async (entry: Entry) => {
    setRestoreError(null);
    try {
      await restoreEntry(list, entry.id);
      setReload((count) => count + 1);
      summary.current?.focus();
    } catch (error) {
      setRestoreError(errorMessage(error));
    }
  };

  return (
    <details
      className="border-t border-line pt-3"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open) setReload((count) => count + 1);
      }}
    >
      <summary ref={summary} className="cursor-pointer py-1 text-sm font-medium text-ink touch:py-3">
        Deleted
      </summary>
      <div className="flex flex-col gap-2 pt-2">
        {!loaded && !state.error && <p role="status" className="text-sm text-ink-soft">Loading deleted {kind}s.</p>}
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        {loaded && !state.error && state.entries.length === 0 && (
          <p className="text-sm text-ink-soft">No deleted {kind}s.</p>
        )}
        {restoreError && <p role="alert" className="text-sm text-danger">{restoreError}</p>}
        {loaded && state.entries.length > 0 && (
          <ul>
            {state.entries.map((entry) => (
              <li key={entry.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
                <span className="min-w-0 truncate font-serif text-ink">{entry.title || `Untitled ${kind}`}</span>
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Restore ${entry.title || `untitled ${kind}`}`}
                  onClick={() => void restore(entry)}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
