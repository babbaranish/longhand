"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { counted } from "@/components/shelf/format";
import { Button, Field, Input } from "@/components/ui";
import type { Manuscript } from "@/lib/import/read";
import { MAX_MANUSCRIPT_CHAPTERS } from "@/lib/import-limits";
import type { ManuscriptImport } from "@/lib/types";
import { choiceRow, Problem, StepButtons, StepTitle } from "./import-parts";

const FOUND_BY = { headings: "headings", lines: "lines such as “Chapter 1” or “1”", pages: "page breaks" };

/** The chapters found in a Word, Markdown or text file, before anything is created. */
export function ManuscriptStep({ manuscript, fileName, busy, error, onAdd, onBack, onCancel }: {
  manuscript: Manuscript;
  fileName: string;
  busy: boolean;
  error: string | null;
  onAdd: (book: ManuscriptImport) => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  const { found } = manuscript;
  const tooMany = found.chapters.length > MAX_MANUSCRIPT_CHAPTERS;
  const choice = found.by !== null && found.chapters.length > 1 && !tooMany;
  const [title, setTitle] = useState(manuscript.title);
  // A page break is a weak sign of a chapter, so that split has to be asked for.
  const [split, setSplit] = useState(found.by !== "pages");
  const [checked, setChecked] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);

  const chapters = found.by === null || found.chapters.length === 0 || tooMany || (choice && !split) ? [found.whole] : found.chapters;
  const notes = chapters === found.chapters ? [...manuscript.notes, ...found.notes] : manuscript.notes;
  const titleError = checked && !title.trim() ? "Give the book a title. You can change it later." : undefined;

  function add() {
    // Drawn first, so a screen reader that follows the focus finds the message.
    flushSync(() => setChecked(true));
    if (!title.trim()) titleField.current?.focus();
    else onAdd({ title: title.trim(), chapters: chapters.map(({ title, content }) => ({ title, content: { type: "doc", content } })) });
  }

  return (
    <>
      <div className="grid gap-1">
        <StepTitle>Check the book before it is added</StepTitle>
        <p className="text-sm text-ink-soft wrap-anywhere">Read from {fileName}. The file itself is not changed.</p>
      </div>
      <Field label="Book title" error={titleError} required>
        <Input ref={titleField} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} autoComplete="off" disabled={busy} />
      </Field>

      {choice && (
        <fieldset disabled={busy} className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Chapters</legend>
          <label className={choiceRow}>
            <input type="radio" name="split" checked={split} onChange={() => setSplit(true)} className="mt-0.5 size-4 shrink-0 accent-green touch:mt-0" />
            <span>
              Split into chapters
              <span className="block text-ink-soft">{counted(found.chapters.length, "chapter")} found by {FOUND_BY[found.by!]}.</span>
            </span>
          </label>
          <label className={choiceRow}>
            <input type="radio" name="split" checked={!split} onChange={() => setSplit(false)} className="mt-0.5 size-4 shrink-0 accent-green touch:mt-0" />
            Keep as one chapter
          </label>
        </fieldset>
      )}
      {found.by === null && (
        <p className="text-sm">
          No chapters were found, so the whole text becomes one chapter. To have it split, give each chapter title the Heading 1 style, or start each
          chapter with a line such as “Chapter 1”, and choose the file again.
        </p>
      )}
      {tooMany && (
        <p className="text-sm">
          More than {MAX_MANUSCRIPT_CHAPTERS.toLocaleString("en-US")} chapter titles were found, which is the limit, so the whole text becomes one chapter.
        </p>
      )}

      {notes.length > 0 && (
        <div className="grid gap-1 text-sm">
          <p className="font-medium">What is different from the file</p>
          <ul className="list-disc pl-5 text-ink-soft">
            {notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </div>
      )}

      <div className="grid gap-2">
        <p className="text-sm font-medium tabular-nums">
          {counted(chapters.length, "chapter")}, {counted(chapters.reduce((sum, chapter) => sum + chapter.words, 0), "word")}
        </p>
        {/* Focusable, so that a long list can be scrolled with the keyboard. */}
        <ol tabIndex={0} aria-label="Chapters to add" className="max-h-60 overflow-y-auto overscroll-contain border-y border-line">
          {chapters.map((chapter, i) => (
            <li key={i} className="flex items-baseline gap-3 border-b border-line py-2 text-sm last:border-b-0">
              <span className="min-w-0 flex-1 wrap-anywhere">{chapter.title}</span>
              <span className="shrink-0 text-ink-soft tabular-nums">{counted(chapter.words, "word")}</span>
            </li>
          ))}
        </ol>
      </div>
      <Problem>{error}</Problem>
      <StepButtons>
        <Button variant="quiet" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button variant="quiet" disabled={busy} onClick={onBack}>Choose another file</Button>
        <Button busy={busy} onClick={add}>{busy ? "Adding" : "Add to shelf"}</Button>
      </StepButtons>
    </>
  );
}
