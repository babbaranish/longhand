"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { memo, useEffect, useState } from "react";
import { Editor } from "@/components/editor/Editor";
import { Button } from "@/components/ui";
import { checksExtension } from "@/lib/checks/extension";
import { useDocument, type DocumentView } from "@/lib/manuscript/use-document";
import { placeOf, type OutlineRow } from "@/lib/outline";
import type { Preferences } from "@/lib/types";
import { counted } from "./SaveState";

export type TextActions = Pick<DocumentView, "flush" | "pull"> & { nodeId: string };

/** One list for every chapter: a new one would make the editor start again. The panel switches the checks on. */
const CHECKS = [checksExtension()];
/** Saving and counting redraw the chapter around the text, never the text. */
const QuietEditor = memo(Editor);

/** Key by chapter, so that no document is ever swapped under a live editor. */
export function ChapterText({
  nodeId, label, projectId, preferences, editable, restored, onEditor, onText, onWords,
}: {
  nodeId: string;
  label: string;
  projectId: string;
  preferences: Preferences;
  editable: boolean;
  /** goes up after an older version was restored */
  restored: number;
  /** These three must keep their identity. */
  onEditor(editor: TiptapEditor | null): void;
  onText(actions: TextActions | null): void;
  onWords(nodeId: string, count: number): void;
}) {
  const { doc, error, saveState, wordCount, flush, pull } = useDocument(nodeId);
  const ready = doc !== null;

  useEffect(() => {
    if (!ready) return;
    onText({ nodeId, flush, pull });
    return () => onText(null);
  }, [ready, nodeId, flush, pull, onText]);

  useEffect(() => {
    if (wordCount !== null) onWords(nodeId, wordCount);
  }, [nodeId, wordCount, onWords]);

  if (doc) {
    return (
      // A new editor on the same document starts with an empty undo history. The old one would undo into the restored text.
      <QuietEditor
        key={restored} doc={doc} label={label} preferences={preferences} projectId={projectId} editable={editable}
        extraExtensions={CHECKS} onReady={onEditor}
      />
    );
  }
  if (error) return <NotOpened offline={saveState === "offline"} error={error} pull={pull} />;
  return <p role="status" className="p-8 text-center text-sm text-ink-soft">Opening</p>;
}

function NotOpened({ offline, error, pull }: { offline: boolean; error: string; pull(): Promise<void> }) {
  const [trying, setTrying] = useState(false);
  return (
    <div className="mx-auto flex max-w-[52ch] flex-col items-center gap-4 px-5 py-12 text-center">
      <p role="alert" className={`text-pretty ${offline ? "text-ink" : "text-danger"}`}>{error}</p>
      <Button
        variant="quiet" busy={trying} className="max-lg:h-11"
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

/** A part holds no text, so opening one shows what is in it. */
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
        <ol aria-label="Chapters in this part" className="w-full">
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
        <p className="text-ink-soft">This part has no chapters yet.</p>
      )}
      <Button variant={chapters.length ? "quiet" : "primary"} className="max-lg:h-11 print:hidden" onClick={onAdd}>Add a chapter</Button>
    </div>
  );
}

export function EmptyBook({ onAdd }: { onAdd(): void }) {
  return (
    <div className="flex flex-col items-center gap-4 px-5 pt-[20vh] text-center">
      <p className="text-ink-soft">This book has no chapters yet.</p>
      <Button className="max-lg:h-11" onClick={onAdd}>Add the first chapter</Button>
    </div>
  );
}
