"use client";

import { Star } from "lucide-react";
import { Button, Dialog } from "@/components/ui";
import { useLiveStats } from "@/lib/manuscript/live-stats";
import type { Draft } from "@/lib/types";

export const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;

export const PrimaryMark = () => (
  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-ink">
    <Star aria-hidden="true" size={13} strokeWidth={2} fill="currentColor" />
    Primary
  </span>
);

/** Counted as the writer types where the draft is open. */
export function DraftWords({ draft }: { draft: Draft }) {
  const words = useLiveStats(draft.id)?.words ?? draft.wordCount;
  return <span className="tabular-nums">{`${words.toLocaleString()} ${words === 1 ? "word" : "words"}`}</span>;
}

/** Says what it means before another draft becomes the one that counts. */
export function PrimaryDialog({ draft, primary, onClose, onConfirm }: {
  /** null while closed */
  draft: Draft | null;
  primary: Draft | undefined;
  onClose(): void;
  onConfirm(draft: Draft): void;
}) {
  return (
    <Dialog
      open={draft !== null} onClose={onClose} title="Make this the primary draft?"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onClose(); if (draft) onConfirm(draft); }}>Make primary</Button>
        </>
      }
    >
      <p className="text-sm text-pretty">
        {`“${draft?.name}” will be the one that counts for the book: its words, search and exports. “${primary?.name}” stays here with all its text.`}
      </p>
    </Dialog>
  );
}

/** What the marks of a comparison mean, drawn as they are in the text. */
export const Legend = ({ left, right }: { left: string; right: string }) => (
  <ul aria-label="What the marks mean" className="flex flex-wrap gap-x-5 gap-y-0.5 text-xs text-ink-soft short:hidden">
    <li><span className="compare-words compare-removed text-ink">Struck through</span>{` only in ${left}`}</li>
    <li><span className="compare-words compare-added text-ink">Underlined</span>{` only in ${right}`}</li>
    <li><span aria-hidden="true" className="mr-1.5 inline-block h-3 border-l-2 border-line-strong align-[-0.15em]" />Line in the margin: a changed paragraph</li>
  </ul>
);

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");
