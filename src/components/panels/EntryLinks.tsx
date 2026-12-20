"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import {
  entryNeedsAttention,
  errorMessage,
  newOtherCopies,
  openEntryDraft,
  subscribeEntryDrafts,
  type SaveKey,
  type SavePhase,
} from "@/lib/entry-draft";
import { flatten } from "@/lib/tree";
import type { Entry, EntryData, EntryKind, NodeKind, TreeNode } from "@/lib/types";

export type Toast = ReturnType<typeof useToast>;

const NOUN: Record<EntryKind, string> = { note: "note", character: "character" };

/**
 * Loads one kind of entry for a book. `refresh` re-reads it quietly after a save. If the server kept
 * another copy of an entry, the writer is told once, in plain words.
 */
export function useEntryList(projectId: string, kind: EntryKind) {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const key = `${projectId}:${kind}:${reload}`;
  const path = `/api/entries?projectId=${projectId}&kind=${kind}`;
  const [state, setState] = useState<{ key: string; entries: Entry[]; error: string | null }>({
    key: "",
    entries: [],
    error: null,
  });
  const known = useRef(new Set<string>());
  const inFlight = useRef<AbortController | null>(null);
  const again = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api<Entry[]>(path, { signal: controller.signal })
      .then((entries) => {
        entries.forEach((entry) => known.current.add(entry.id));
        setState({ key, entries, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ key, entries: [], error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [key, path]);

  useEffect(() => () => inFlight.current?.abort(), []);

  const refresh = (): void => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    api<Entry[]>(path, { signal: controller.signal })
      .then((entries) => {
        const copies = newOtherCopies(known.current, entries);
        entries.forEach((entry) => known.current.add(entry.id));
        setState((current) => (current.key === key ? { ...current, entries } : current));
        if (copies.length > 0) {
          toast(`This ${NOUN[kind]} was also changed somewhere else. Both copies are kept.`);
        }
      })
      .catch(() => {
        // A failed refresh changes nothing; the next save refreshes again.
      })
      .finally(() => {
        inFlight.current = null;
        if (again.current && !controller.signal.aborted) {
          again.current = false;
          refresh();
        }
      });
  };

  const loaded = state.key === key;
  return {
    loading: !loaded,
    error: loaded ? state.error : null,
    entries: state.entries,
    setEntries: (update: (entries: Entry[]) => Entry[]) =>
      setState((current) => ({ ...current, entries: update(current.entries) })),
    refresh,
    reload: () => setReload((count) => count + 1),
  };
}

/**
 * Edits one entry through the shared draft in src/lib/entry-draft.ts. Reopening the same entry
 * returns the same draft, so unsaved text is still there after the editor was closed.
 */
export function useEntryDraft(entry: Entry, onSaved: (saved: Entry) => void) {
  const [draft] = useState(() => openEntryDraft(entry));
  const state = useSyncExternalStore(draft.subscribe, draft.getState, draft.getState);

  useEffect(() => {
    draft.setOnSaved(onSaved);
  });
  useEffect(() => {
    draft.attach();
    return () => draft.detach();
  }, [draft]);

  return {
    draft: state.entry,
    phase: state.phase,
    error: state.error,
    setField: <K extends SaveKey>(key: K, value: Entry[K]) => draft.change(key, value),
    setData: (patch: Partial<EntryData>) => draft.change("data", { ...draft.getState().entry.data, ...patch }),
    flush: () => draft.flush(),
    retry: () => void draft.retryNow(),
  };
}

/**
 * Visible words are "Saving" and "Saved". Screen readers hear only trouble and recovery, as in the manuscript
 * view, so an ordinary save does not interrupt them every few seconds.
 */
export function SaveStatus({ phase, error, onRetry }: { phase: SavePhase; error: string | null; onRetry: () => void }) {
  const spoken = useRef<HTMLParagraphElement>(null);
  const troubled = useRef(false);
  useEffect(() => {
    let say: string | null = null;
    if (phase === "error") {
      troubled.current = true;
      say = `Problem saving. ${error ?? ""}`.trim();
    } else if (phase === "saved" && troubled.current) {
      troubled.current = false;
      say = "Everything is saved again.";
    }
    if (say && spoken.current) spoken.current.textContent = say;
  }, [phase, error]);

  return (
    <>
      <p ref={spoken} role="status" className="sr-only" />
      {phase === "error" ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-danger">
          <span>{error}</span>
          <Button variant="quiet" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </p>
      ) : (
        <p className="text-sm text-ink-soft">{phase === "saving" ? "Saving" : "Saved"}</p>
      )}
    </>
  );
}

/**
 * Moves focus back when a view closes: to the row that was opened, or to the list heading. Call `returnTo`
 * before closing the view; the effect runs once the list is shown again.
 */
export function useReturnFocus(open: string | null, headingId: string) {
  const target = useRef<string | null>(null);
  useEffect(() => {
    if (open !== null || target.current === null) return;
    const element = document.getElementById(target.current) ?? document.getElementById(headingId);
    element?.focus();
    target.current = null;
  }, [open, headingId]);
  return (elementId: string) => {
    target.current = elementId;
  };
}

/** Shown in a list row when its text is not saved yet, so the writer finds it without opening every entry. */
export function UnsavedMark({ id }: { id: string }) {
  const unsaved = useSyncExternalStore(subscribeEntryDrafts, () => entryNeedsAttention(id), () => false);
  return unsaved ? <span className="text-sm text-danger">Not saved yet</span> : null;
}

/** Moves an entry to the bin. Undo restores it, then `restore` lets the list reload. */
export async function trashEntry(entryId: string, message: string, toast: Toast, restore: () => void) {
  await api(`/api/entries/${entryId}`, { method: "PATCH", body: { deleted: true } });
  toast(message, {
    action: {
      label: "Undo",
      run: () => {
        api(`/api/entries/${entryId}`, { method: "PATCH", body: { deleted: false } })
          .then(restore)
          .catch((error: unknown) => toast(errorMessage(error), { tone: "error" }));
      },
    },
  });
}

const KIND_LABEL: Record<NodeKind, string> = { part: "Part", chapter: "Chapter", scene: "Scene", page: "Page" };

/** Chapters and scenes an entry appears in. The parent saves `nodeIds`. */
export function EntryLinks({
  tree,
  nodeIds,
  onChange,
}: {
  tree: TreeNode[];
  nodeIds: string[];
  onChange: (nodeIds: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const nodes = flatten(tree).filter((node) => node.kind !== "part");
  const linked = nodes.filter((node) => nodeIds.includes(node.id));
  const needle = query.trim().toLowerCase();
  const matches = nodes.filter((node) => node.title.toLowerCase().includes(needle));

  const toggle = (id: string) =>
    onChange(nodeIds.includes(id) ? nodeIds.filter((nodeId) => nodeId !== id) : [...nodeIds, id]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-ink">Chapters</h3>
        <Button variant="quiet" size="sm" aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
          {adding ? "Done" : "Add chapter"}
        </Button>
      </div>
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
                  <span className="text-sm text-ink-soft">{KIND_LABEL[node.kind]}</span>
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
  onRestored,
}: {
  projectId: string;
  kind: EntryKind;
  onRestored: () => void;
}) {
  const noun = NOUN[kind];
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
      await api(`/api/entries/${entry.id}`, { method: "PATCH", body: { deleted: false } });
      setReload((count) => count + 1);
      onRestored();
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
      <summary ref={summary} className="min-h-11 cursor-pointer text-sm font-medium text-ink">
        Deleted
      </summary>
      <div className="flex flex-col gap-2 pt-2">
        {!loaded && !state.error && <p role="status" className="text-sm text-ink-soft">Loading deleted {noun}s.</p>}
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        {loaded && !state.error && state.entries.length === 0 && (
          <p className="text-sm text-ink-soft">No deleted {noun}s.</p>
        )}
        {restoreError && <p role="alert" className="text-sm text-danger">{restoreError}</p>}
        {loaded && state.entries.length > 0 && (
          <ul>
            {state.entries.map((entry) => (
              <li key={entry.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
                <span className="min-w-0 truncate font-serif text-ink">{entry.title || `Untitled ${noun}`}</span>
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Restore ${entry.title || `untitled ${noun}`}`}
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
