"use client";

import { Columns2, Copy, Ellipsis, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Doc, Transaction } from "yjs";
import { Button, Dialog, Menu, type MenuItem, useToast } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { ago } from "@/components/ui/SaveStatus";
import { sessions } from "@/lib/manuscript/browser";
import type { Draft, TreeNode } from "@/lib/types";
import { copyName, type DraftResult, isComing, MAX_NAME, nextName, sidesOf } from "./draft-list";
import { DraftWords, icon, messageOf, PrimaryDialog, PrimaryMark } from "./parts";
import { restoreDraft, sendText, useDrafts } from "./use-drafts";

/** A draft that was left sends its last words a moment later. Its stored count is right after that. */
const SETTLED = 2_500;

type Question = { about: "primary" | "delete" | "compare"; draft: Draft };

/** The drafts of one chapter. Key it by the chapter. */
export function DraftsPanel({ node, documentId, onOpen, onCompare, onChange }: {
  node: TreeNode;
  /** the open draft */
  documentId: string;
  onOpen(documentId: string): void;
  onCompare(left: string, right: string): void;
  onChange(change: DraftResult): void;
}) {
  const toast = useToast();
  const { drafts, deleted, failed, list } = useDrafts(node.id);
  const [question, setQuestion] = useState<Question | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const primary = drafts?.find((draft) => draft.isPrimary);
  const close = () => setQuestion(null);

  useEffect(() => {
    void list.refresh();
    list.refreshDeleted().catch(() => {});
    const timer = setTimeout(() => void list.refresh(), SETTLED);
    return () => clearTimeout(timer);
  }, [list, documentId]);

  /** The list shows the change at once. This is for the rest of the workspace, or for saying that it did not work. */
  async function save(change: Promise<DraftResult>, done?: () => void) {
    try {
      onChange(await change);
      done?.();
    } catch (error) {
      toast(messageOf(error), { tone: "error" });
    }
  }

  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  /** Returns what says, once, whether the writer is still in the same place and has written nothing since. */
  function watchWriter(): () => boolean {
    // The address has the chapter, the draft and what is in the page's place.
    const { search } = location;
    const { doc } = sessions().view(documentId);
    let wrote = false;
    const onInput = () => { wrote = true; };
    // Pasting and the toolbar change the text too. What arrives from the server or another window is not the writer's.
    const onUpdate = (_update: Uint8Array, _origin: unknown, _doc: Doc, { local }: Transaction) => { wrote ||= local; };
    document.addEventListener("input", onInput, true);
    doc?.on("update", onUpdate);
    return () => {
      document.removeEventListener("input", onInput, true);
      doc?.off("update", onUpdate);
      return here.current && !wrote && location.search === search;
    };
  }

  async function add(copyOf?: Draft) {
    if (!drafts) return;
    const stayed = watchWriter();
    try {
      const draft = await list.create(copyOf ? copyName(copyOf.name) : nextName(drafts), copyOf, copyOf && (() => sendText(copyOf.id)));
      // On a slow line the writer may have gone on, and must not be taken away in the middle of a sentence.
      if (!stayed()) {
        toast(`${copyOf ? "Duplicated as" : "Added"} “${draft.name}”`, { action: { label: "Open", run: () => onOpen(draft.id) } });
        return;
      }
      onOpen(draft.id);
      if (copyOf) toast(`You are now in ${draft.name}`);
    } catch (error) {
      stayed();
      toast(messageOf(error), { tone: "error" });
    }
  }

  function remove(draft: Draft) {
    close();
    if (draft.id === documentId && primary) onOpen(primary.id);
    void save(list.remove(draft.id, () => sendText(draft.id)), () =>
      toast(`Deleted “${draft.name}”`, { action: { label: "Undo", run: () => void save(list.putBack(draft)) } }),
    );
  }

  function compare(draft: Draft, others: Draft[]) {
    if (others.length === 1) onCompare(...sidesOf(draft, others[0]));
    else setQuestion({ about: "compare", draft });
  }

  if (failed) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-ink-soft">The drafts didn’t load. Check the connection and try again.</p>
        <Button variant="outline" size="sm" onClick={() => void list.refresh()}>Try again</Button>
      </div>
    );
  }
  if (!drafts) return <p className="text-sm text-ink-soft">Loading drafts</p>;

  const othersOf = (draft: Draft) => drafts.filter((one) => one.id !== draft.id && !isComing(one));
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Drafts" className="flex flex-col border-t border-line">
        {drafts.map((draft) => {
          const others = othersOf(draft);
          return (
            <Row
              key={draft.id} draft={draft} open={draft.id === documentId} renaming={renaming === draft.id}
              onOpen={() => onOpen(draft.id)}
              onRenamed={(name) => {
                setRenaming(null);
                if (name && name !== draft.name) void save(list.rename(draft.id, name));
              }}
              items={[
                { label: "Rename", icon: Pencil, onSelect: () => setRenaming(draft.id) },
                { label: "Duplicate", icon: Copy, onSelect: () => void add(draft) },
                ...(others.length ? [{ label: "Compare with…", icon: Columns2, onSelect: () => compare(draft, others) }] : []),
                ...(draft.isPrimary ? [] : [
                  { label: "Make primary", icon: Star, onSelect: () => setQuestion({ about: "primary", draft }) },
                  { label: "Delete", icon: Trash2, danger: true, onSelect: () => setQuestion({ about: "delete", draft }) },
                ]),
              ]}
            />
          );
        })}
      </ul>
      <div>
        <Button variant="outline" onClick={() => void add()}><Plus {...icon} />New blank draft</Button>
      </div>
      <p className="text-sm text-pretty text-ink-soft">
        {drafts.length === 1
          ? "A second draft is another take on this chapter. This one stays as it is."
          : "The primary draft counts for the book, search and exports. To delete it, first make another draft primary."}
      </p>

      {!!deleted?.length && (
        <details>
          <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium touch:py-3">{`Deleted drafts (${deleted.length})`}</summary>
          <ul aria-label="Deleted drafts" className="mt-2 flex flex-col border-t border-line">
            {deleted.map((draft) => (
              <li key={draft.id} className="flex items-center gap-3 border-b border-line py-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-serif text-[0.9375rem] wrap-anywhere">{draft.name}</span>
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-soft">
                    <DraftWords draft={draft} />
                    <Edited at={draft.updatedAt} />
                  </span>
                </div>
                <Button
                  variant="outline" size="sm" className="shrink-0 touch:h-11" aria-label={`Restore ${draft.name}`}
                  onClick={() => void save(restoreDraft(list, draft), () => toast(`Restored “${draft.name}”`, { action: { label: "Open", run: () => onOpen(draft.id) } }))}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <PrimaryDialog
        draft={question?.about === "primary" ? question.draft : null} primary={primary} onClose={close}
        onConfirm={(draft) => void save(list.makePrimary(draft.id))}
      />
      <Dialog
        open={question?.about === "delete"} onClose={close} title="Delete this draft?"
        footer={
          <>
            <Button variant="quiet" onClick={close}>Cancel</Button>
            <Button variant="danger" onClick={() => question && remove(question.draft)}>Delete draft</Button>
          </>
        }
      >
        <p className="text-sm text-pretty">{`“${question?.draft.name}” goes away with its text. The other drafts stay as they are. You can bring it back from “Deleted drafts”.`}</p>
      </Dialog>
      <Dialog
        open={question?.about === "compare"} onClose={close} title={`Compare “${question?.draft.name}” with`}
        footer={<Button variant="quiet" onClick={close}>Cancel</Button>}
      >
        <ul className="flex flex-col">
          {question && othersOf(question.draft).map((other) => (
            <li key={other.id}>
              <button
                type="button"
                onClick={() => { close(); onCompare(...sidesOf(question.draft, other)); }}
                className="flex min-h-11 w-full flex-wrap items-center gap-x-3 rounded-sm px-2 py-1.5 text-left hover:bg-ink/8"
              >
                <span className="min-w-0 flex-1 font-serif wrap-anywhere">{other.name}</span>
                {other.isPrimary && <PrimaryMark />}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}

function Row({ draft, open, renaming, items, onOpen, onRenamed }: {
  draft: Draft;
  open: boolean;
  renaming: boolean;
  items: MenuItem[];
  onOpen(): void;
  onRenamed(name: string | null): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const coming = isComing(draft);
  const about = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-soft">
      {draft.isPrimary && <PrimaryMark />}
      <DraftWords draft={draft} />
      <span>{coming ? "Being made" : open ? "Open now" : <Edited at={draft.updatedAt} />}</span>
    </span>
  );
  return (
    <li className={cx("flex items-start gap-1 border-b border-line", open && "-mx-2 bg-green-wash px-2")}>
      {renaming ? (
        <div className="flex min-w-0 flex-1 flex-col gap-1 py-2">
          <Rename
            name={draft.name}
            onEnd={(name, byKey) => {
              onRenamed(name);
              // The button comes back with the next drawing.
              if (byKey) requestAnimationFrame(() => button.current?.focus());
            }}
          />
          {about}
        </div>
      ) : (
        <button
          ref={button} type="button" onClick={onOpen} disabled={coming} aria-current={open || undefined}
          className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 rounded-sm py-2.5 text-left hover:text-green disabled:opacity-60 disabled:hover:text-ink"
        >
          <span className="font-serif text-[0.9375rem] wrap-anywhere">{draft.name}</span>
          {about}
        </button>
      )}
      {!coming && (
        <span className="py-1.5">
          <Menu
            label={`Actions for ${draft.name}`} items={items}
            trigger={<span className="inline-flex size-9 items-center justify-center touch:size-11"><Ellipsis {...icon} /></span>}
          />
        </span>
      )}
    </li>
  );
}

/** Drawn in the browser only: the list is never part of the page the server sends. */
function Edited({ at }: { at: string }) {
  const [now] = useState(() => Date.now());
  return (
    <time dateTime={at} title={new Date(at).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" })}>
      {`Edited ${ago(at, now)}`}
    </time>
  );
}

function Rename({ name, onEnd }: { name: string; onEnd(name: string | null, byKey: boolean): void }) {
  const input = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const end = (next: string | null, byKey: boolean) => {
    if (ended.current) return;
    ended.current = true;
    onEnd(next?.trim() || null, byKey);
  };
  return (
    <input
      ref={input} aria-label={`Name of ${name}`} defaultValue={name} maxLength={MAX_NAME} autoComplete="off"
      onBlur={(event) => end(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") end(event.currentTarget.value, true);
        else if (event.key === "Escape") {
          // Only the name closes, not a drawer around it.
          event.preventDefault();
          event.stopPropagation();
          end(null, true);
        }
      }}
      className="h-9 w-full min-w-0 rounded-sm border border-line-strong bg-raised px-2 font-serif text-[0.9375rem] touch:h-11 touch:text-base"
    />
  );
}
