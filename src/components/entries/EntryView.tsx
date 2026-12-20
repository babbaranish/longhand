"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, IconButton, SaveStatus, useToast } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { errorMessage, type FieldKey } from "@/lib/entry-draft";
import type { EntryKind, TreeNode } from "@/lib/types";
import { EntryForm, EntryReading, entryName, fieldId } from "./EntryBody";
import { trashEntry, useEntries, useEntryDraft } from "./entry-store";
import { Portrait } from "./Portrait";

const STEPS: Record<string, 1 | -1> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;
const inUse = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));

interface Props {
  projectId: string;
  kind: EntryKind;
  id: string;
  nodes: TreeNode[];
  editing: boolean;
  onEditing(editing: boolean): void;
  onGo(id: string): void;
  onClose(): void;
  /** opens a linked chapter, scene or page */
  onOpenNode?(nodeId: string): void;
}

/** One character or note over the whole page: to read, and to edit in the same place. */
export function EntryView({ projectId, kind, id, nodes, editing, onEditing, onGo, onClose, onOpenNode }: Props) {
  const toast = useToast();
  const { list, entries, loading, error, retry } = useEntries(projectId, kind);
  const at = entries.findIndex((entry) => entry.id === id);
  const { draft, state } = useEntryDraft(id, entries[at] ?? null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const top = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stepped = useRef(false);
  const editAt = useRef<FieldKey | null>(null);

  useEffect(() => list.hold(), [list]);

  const ready = state !== null;
  const failed = state?.phase === "failed";
  const arrive = useEffectEvent(() => {
    top.current?.scrollIntoView({ block: "start" });
    // After a step the focus stays on the button or where the keys were pressed, ready for the next one.
    if (stepped.current) stepped.current = false;
    else if (editing) document.getElementById(fieldId("title"))?.focus();
    else heading.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (ready) arrive();
  }, [id, ready]);

  useEffect(() => {
    if (editing && editAt.current) document.getElementById(fieldId(editAt.current))?.focus();
    editAt.current = null;
  }, [editing]);

  const go = (step: 1 | -1) => {
    const next = at < 0 ? undefined : entries[at + step];
    if (!next) return;
    stepped.current = true;
    setDeleteError(null);
    onGo(next.id);
  };
  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const step = STEPS[event.key];
    if (!step || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    const target = event.target as Element | null;
    if (target?.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(":modal")) return;
    event.preventDefault();
    go(step);
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const saveNow = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    event.stopPropagation();
    void draft?.saveNow();
  };

  const remove = async () => {
    if (!draft) return;
    setDeleting(true);
    setDeleteError(null);
    // Sent first, so that Undo brings back the latest words too.
    await draft.flush();
    try {
      await trashEntry(list, draft.getState().entry, toast);
      onClose();
    } catch (caught) {
      setDeleteError(errorMessage(caught));
    } finally {
      setDeleting(false);
    }
  };

  const stepButton = (step: 1 | -1, children: ReactNode) => (
    <IconButton
      label={`${step < 0 ? "Previous" : "Next"} ${kind}`}
      aria-keyshortcuts={step < 0 ? "Alt+ArrowLeft Alt+ArrowUp" : "Alt+ArrowRight Alt+ArrowDown"}
      // Not `disabled`, which would drop the focus at the first and last one.
      aria-disabled={at < 0 || !entries[at + step]}
      className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onClick={() => go(step)}
    >
      {children}
    </IconButton>
  );

  return (
    <section
      ref={top} aria-label={kind === "note" ? "Note" : "Character"} onKeyDown={saveNow}
      className="flex min-h-full w-full min-w-0 flex-col bg-page"
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-line bg-page px-2 py-1.5">
        <IconButton label="Back to writing" onClick={onClose}><X {...icon} /></IconButton>
        {/* On a phone these give their room to the save status, so that the bar stays one row. */}
        <div className={cx("flex items-center gap-x-1", editing && "max-sm:hidden")}>
          {stepButton(-1, <ChevronLeft {...icon} />)}
          <p role="status" className="text-sm whitespace-nowrap text-ink-soft tabular-nums">
            {/* Heard after a step. While editing, the name changes with every key. */}
            {state && !editing && <span className="sr-only">{entryName(state.entry)}, </span>}
            {at >= 0 && `${at + 1} of ${entries.length}`}
          </p>
          {stepButton(1, <ChevronRight {...icon} />)}
        </div>
        {state && (
          <>
            {/* Named, because the status of the chapter is in the bar above. A failed save gets a row of its own, with room for the reason. */}
            <div
              className={cx(
                "flex min-w-0 text-xs text-ink-soft max-sm:flex-col sm:items-center sm:gap-x-2",
                failed ? "order-1 w-full flex-wrap px-2" : "flex-1 justify-end pr-1 max-sm:items-end",
                !failed && !editing && "max-sm:hidden",
              )}
            >
              {state.phase !== "idle" && <span className="max-w-full min-w-0 truncate">{entryName(state.entry)}</span>}
              <SaveStatus
                info={state}
                className={failed ? "flex-wrap *:data-reason:basis-full *:data-reason:whitespace-normal" : "max-sm:min-h-0 sm:shrink-0"}
              />
            </div>
            <Button
              variant={editing ? "primary" : "outline"}
              className="ml-auto"
              onClick={() => {
                if (editing) void draft?.flush();
                onEditing(!editing);
              }}
            >
              {editing ? "Done" : "Edit"}
            </Button>
          </>
        )}
      </div>

      {state && draft ? (
        <div key={id} className="mx-auto flex w-full max-w-[42rem] flex-col gap-8 px-5 pt-8 pb-24">
          {editing ? (
            <>
              <h1 ref={heading} tabIndex={-1} className="sr-only">Edit {entryName(state.entry)}</h1>
              <EntryForm
                projectId={projectId} state={state} draft={draft} nodes={nodes}
                tags={inUse(entries.flatMap((entry) => entry.tags))}
                categories={inUse(entries.flatMap((entry) => entry.data.category?.trim() || []))}
              />
              {deleteError && <p role="alert" className="text-sm text-danger">{deleteError}</p>}
              <Button variant="danger" size="sm" className="self-start" busy={deleting} onClick={() => void remove()}>
                Delete {kind}
              </Button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-5">
                {kind === "character" && <Portrait entry={state.entry} className="size-28 text-4xl max-sm:size-20 max-sm:text-3xl" />}
                <div className="min-w-0">
                  <h1 ref={heading} tabIndex={-1} className="font-serif text-3xl break-words text-ink outline-none max-sm:text-2xl">
                    {entryName(state.entry)}
                  </h1>
                </div>
              </div>
              <EntryReading
                entry={state.entry} nodes={nodes} onOpenNode={onOpenNode}
                onAdd={(field) => {
                  editAt.current = field;
                  onEditing(true);
                }}
              />
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 p-5 text-sm">
          {loading && <p role="status" className="text-ink-soft">Opening</p>}
          {error && (
            <>
              <p role="alert" className="text-danger">{error}</p>
              <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
            </>
          )}
          {!loading && !error && (
            <p>This {kind} is not in the book any more. If it was deleted, you can restore it under Deleted in the list.</p>
          )}
        </div>
      )}
    </section>
  );
}
