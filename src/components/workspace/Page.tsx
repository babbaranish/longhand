"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { useDrafts } from "@/components/drafts/use-drafts";
import { Editor } from "@/components/editor/Editor";
import { Button } from "@/components/ui";
import { checksExtension } from "@/lib/checks/extension";
import { sessions } from "@/lib/manuscript/browser";
import { useDocument, type DocumentView } from "@/lib/manuscript/use-document";
import { placeOf, type OutlineRow } from "@/lib/outline";
import { TEXT_KINDS, type Draft, type Preferences } from "@/lib/types";
import { cx } from "@/components/ui/cx";
import { counted } from "./SaveState";

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75, className: "shrink-0 text-ink-soft" } as const;

export type TextActions = Pick<DocumentView, "flush" | "pull"> & { documentId: string };

/** One list for every chapter: a new one would make the editor start again. The panel switches the checks on. */
const CHECKS = [checksExtension()];
/** Saving and counting redraw the chapter around the text, never the text. */
const QuietEditor = memo(Editor);

export const Waiting = () => <p role="status" className="p-8 text-center text-sm text-ink-soft">Opening</p>;

/** Key by draft, so that no document is ever swapped under a live editor. */
export function ChapterText({
  documentId, label, projectId, preferences, editable, restored, onEditor, onText, onWords,
}: {
  documentId: string;
  label: string;
  projectId: string;
  preferences: Preferences;
  editable: boolean;
  /** goes up after an older version was restored */
  restored: number;
  /** These three must keep their identity. */
  onEditor(editor: TiptapEditor | null, documentId: string): void;
  onText(actions: TextActions | null): void;
  onWords(documentId: string, count: number): void;
}) {
  const { doc, error, wordCount, flush, pull } = useDocument(documentId);
  const ready = doc !== null;
  const onReady = useCallback((editor: TiptapEditor | null) => onEditor(editor, documentId), [onEditor, documentId]);

  useEffect(() => {
    if (!ready) return;
    onText({ documentId, flush, pull });
    return () => onText(null);
  }, [ready, documentId, flush, pull, onText]);

  // Before anything is painted: the words in this count are no longer among the unsaved ones that are added to it.
  useLayoutEffect(() => {
    if (wordCount !== null) onWords(documentId, wordCount);
  }, [documentId, wordCount, onWords]);
  // Nothing here hears of the last save once the chapter is left, so its own count stands in for the server's.
  useEffect(() => () => {
    const last = sessions().stats(documentId);
    if (last) onWords(documentId, last.words);
  }, [documentId, onWords]);

  if (doc) {
    return (
      // A new editor on the same document starts with an empty undo history. The old one would undo into the restored text.
      <QuietEditor
        key={restored} doc={doc} label={label} preferences={preferences} projectId={projectId} editable={editable}
        extraExtensions={CHECKS} onReady={onReady}
      />
    );
  }
  return error ? <NotOpened error={error} pull={pull} /> : <Waiting />;
}

/**
 * Waits until it is known that these drafts are the chapter's, or that it can't be known now. No ids: nothing to ask.
 * A deleted draft is still the chapter's, and one that is open already stays open while the server is asked about it.
 */
export function DraftGate({ nodeId, ids, onMissing, children }: {
  nodeId: string;
  ids: string[];
  onMissing(): void;
  children: ReactNode;
}) {
  const { drafts, deleted, failed, list } = useDrafts(nodeId);
  const key = ids.join();
  const [passed, setPassed] = useState("");
  const isIn = (known: Draft[] | null) => (id: string) => !!known?.some((draft) => draft.id === id);
  const others = drafts ? ids.filter((id) => !isIn(drafts)(id)) : [];
  const missing = deleted !== null && !others.every(isIn(deleted));
  if (passed !== key && (drafts ? !others.length || (deleted && !missing) : failed)) setPassed(key);

  const asking = others.length > 0 && !deleted;
  const ask = useEffectEvent(() => void list.refreshDeleted().catch(() => setPassed(key)));
  useEffect(() => {
    if (asking) ask();
  }, [asking]);
  const say = useEffectEvent(onMissing);
  useEffect(() => {
    if (missing) say();
  }, [missing]);
  return missing || (key && passed !== key) ? <Waiting /> : children;
}

function NotOpened({ error, pull }: { error: string; pull(): Promise<void> }) {
  const [trying, setTrying] = useState(false);
  return (
    <div className="mx-auto flex max-w-[52ch] flex-col items-center gap-4 px-5 py-12 text-center">
      <p role="alert" className="text-pretty">{error}</p>
      <Button
        variant="quiet" busy={trying} className="touch:h-11"
        onClick={() => {
          setTrying(true);
          pull().catch(() => {}).finally(() => setTrying(false));
        }}
      >
        Try again
      </Button>
    </div>
  );
}

/** At the end of the text: the one before and the one after in reading order, whatever act or part they are in. */
export function Neighbours({ activeId, rows, onOpen }: { activeId: string; rows: OutlineRow[]; onOpen(id: string): void }) {
  const texts = rows.filter(({ kind }) => kind !== "section" && TEXT_KINDS.includes(kind));
  const at = texts.findIndex(({ id }) => id === activeId);
  const go = (row: OutlineRow | undefined, next: boolean) => row && (
    <button
      type="button" onClick={() => onOpen(row.id)}
      className={cx("flex min-h-11 max-w-[48%] min-w-0 items-center gap-2 rounded-sm px-2 py-1 hover:bg-ink/5", next ? "ml-auto flex-row-reverse text-right" : "text-left")}
    >
      {next ? <ChevronRight {...icon} /> : <ChevronLeft {...icon} />}
      <span className="min-w-0">
        <span className="block text-xs text-ink-soft">{next ? "Next" : "Previous"}</span>
        <span className="line-clamp-2 font-serif wrap-anywhere">{row.label}</span>
      </span>
    </button>
  );
  return (
    <nav aria-label="Previous and next" className="mx-auto flex min-h-32 w-full max-w-[42rem] items-start gap-2 px-3 pt-4 print:hidden">
      {go(texts[at - 1], false)}
      {go(texts[at + 1], true)}
    </nav>
  );
}

/** An act or a part holds no text, so opening one shows what is in it. */
export function PartChapters({ part, rows, onOpen, onAdd }: {
  part: OutlineRow;
  rows: OutlineRow[];
  onOpen(id: string): void;
  onAdd(): void;
}) {
  const chapters = rows.filter((row) => row.kind === "chapter" && placeOf(row).parentId === part.id);
  return (
    <div className="mx-auto flex max-w-[60ch] flex-col items-center gap-6 px-5 py-12">
      {chapters.length ? (
        <ol aria-label={`Chapters in this ${part.kind}`} className="w-full">
          {chapters.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpen(row.id)}
                className="flex min-h-11 w-full items-baseline justify-between gap-6 rounded-sm px-3 py-2 text-left hover:bg-ink/5"
              >
                <span className="min-w-0 font-serif text-lg wrap-anywhere">{row.label}</span>
                <span className="shrink-0 text-sm text-ink-soft tabular-nums">{counted(row.words)}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-ink-soft">{`This ${part.kind} has no chapters yet.`}</p>
      )}
      <Button variant={chapters.length ? "quiet" : "primary"} className="touch:h-11 print:hidden" onClick={onAdd}>Add a chapter</Button>
    </div>
  );
}

export function EmptyBook({ onAdd }: { onAdd(): void }) {
  return (
    <div className="flex flex-col items-center gap-4 px-5 pt-[20vh] text-center">
      <p className="text-ink-soft">This book has no chapters yet.</p>
      <Button className="touch:h-11" onClick={onAdd}>Add the first chapter</Button>
    </div>
  );
}
