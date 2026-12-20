"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { Button, useToast } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useDocument } from "@/lib/manuscript/use-document";
import type { TreeNode } from "@/lib/types";
import { messageOf } from "./parts";
import { restoreDraft, useDrafts } from "./use-drafts";

/**
 * Nothing, unless the open draft, its chapter or the book was deleted. Then it stays for as long as that is so: what is written
 * here is stored, but nobody would find it again.
 */
export function DeletedDraft({ node, documentId, onOpen, onChapters }: {
  node: TreeNode;
  documentId: string;
  onOpen?(documentId: string): void;
  /** The chapters may have changed in another window. */
  onChapters?(): void;
}) {
  const toast = useToast();
  const { deleted, pull } = useDocument(documentId);
  const { drafts, deleted: deletedDrafts, gone, list } = useDrafts(node.id);
  /** It was still there when this window opened it. */
  const [wasThere, setWasThere] = useState(false);
  const [known, setKnown] = useState(false);
  const [bookGone, setBookGone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (deleted === false && !wasThere) setWasThere(true);
  if (!deleted && known) setKnown(false);

  // Only now is it worth asking whether the chapter or the book went too, and which draft is the primary one.
  async function bookIsGone() {
    await list.refresh();
    await list.refreshDeleted().catch(() => {});
    // The drafts of a deleted book can't be read either, so only the book itself can tell.
    const book = !list.get().gone || await api(`/api/projects/${node.projectId}`).then(() => true, (error: unknown) =>
      !(error instanceof ApiError && error.code === "not_found"));
    if (!list.get().gone) onChapters?.();
    return !book;
  }
  const ask = useEffectEvent(() => bookIsGone());
  useEffect(() => {
    if (deleted) void ask().then((gone) => {
      setBookGone(gone);
      setKnown(true);
    });
  }, [deleted]);
  if (!deleted || !known) return null;

  const draft = deletedDrafts?.find(({ id }) => id === documentId);
  const primary = drafts?.find(({ isPrimary }) => isPrimary);
  const what = bookGone ? "This book" : gone ? "This chapter" : draft ? `The draft “${draft.name}”` : "This draft";
  const missing = bookGone ? "the book is not on the shelf until you restore it" : gone ? "the chapter is not in the book until you restore it" : "it is not among this chapter’s drafts until you restore it";
  async function restore() {
    setBusy(true);
    try {
      if (bookGone) {
        await api(`/api/projects/${node.projectId}`, { method: "PATCH", body: { deleted: false } });
        // The chapter or the draft may have been deleted before the book was. Then this goes on to say so.
        setBookGone(await bookIsGone());
        await pull();
        return;
      }
      if (gone) {
        await api(`/api/nodes/${node.id}`, { method: "PATCH", body: { deleted: false } });
        await list.refresh();
        onChapters?.();
      }
      if (!draft) await list.refreshDeleted();
      // A draft that went with its chapter is not among these, and came back with it.
      const own = list.get().deleted?.find(({ id }) => id === documentId);
      await (own ? restoreDraft(list, own) : pull());
    } catch (error) {
      toast(messageOf(error), { tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-danger-wash px-4 py-2 text-sm print:hidden">
      <p className="min-w-0 flex-1 basis-64 text-pretty wrap-anywhere">
        {`${what} was deleted${wasThere ? " in another window" : ""}. Its text is kept, with everything you write here, but ${missing}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="touch:h-11" busy={busy} onClick={() => void restore()}>
          {bookGone ? "Restore this book" : gone ? "Restore this chapter" : "Restore this draft"}
        </Button>
        {bookGone && (
          <Link href="/" className="inline-flex h-7 items-center rounded-sm px-2.5 text-xs font-medium hover:bg-ink/8 active:bg-ink/12 touch:h-11">Go to the shelf</Link>
        )}
        {!gone && primary && onOpen && (
          <Button size="sm" variant="quiet" className="touch:h-11" onClick={() => onOpen(primary.id)}>Open the primary draft</Button>
        )}
      </div>
    </div>
  );
}
