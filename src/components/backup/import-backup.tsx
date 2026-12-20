"use client";

import { useId, useState } from "react";
import { counted, number } from "@/components/shelf/format";
import { Button } from "@/components/ui";
import type { ImportMode, ImportPreview } from "@/lib/types";
import { choiceRow, Problem, StepButtons, StepTitle } from "./import-parts";

type Book = ImportPreview["books"][number];
export interface BackupChoice {
  books: { sourceId: string; mode: ImportMode }[];
  looseEntries: boolean;
}

const day = (at: string) => new Date(at).toLocaleDateString("en", { dateStyle: "medium" });
const size = (book: { words: number; chapters?: number }) =>
  [counted(book.words, "word"), book.chapters !== undefined && counted(book.chapters, "chapter")].filter(Boolean).join(", ");

/** What a Longhand file holds, and what to do with each of its books. */
export function BackupStep({ preview, busy, error, onAdd, onBack }: {
  preview: ImportPreview;
  busy: boolean;
  error: string | null;
  onAdd: (choice: BackupChoice) => void;
  onBack: () => void;
}) {
  const [modes, setModes] = useState<Record<string, ImportMode>>({});
  const [loose, setLoose] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const modeOf = (book: Book) => modes[book.sourceId] ?? "copy";

  const replaced = preview.books.filter((book) => modeOf(book) === "replace");
  const nothing = preview.books.every((book) => modeOf(book) === "skip") && !(loose && preview.looseEntries > 0);
  // Asked for even without notes or characters: the goals for every book come with them, and would be lost without a word.
  const add = () => onAdd({ books: preview.books.map((book) => ({ sourceId: book.sourceId, mode: modeOf(book) })), looseEntries: loose });

  if (confirming) {
    return (
      <>
        <StepTitle>{replaced.length === 1 ? `Replace “${replaced[0].existing!.title}”?` : `Replace ${replaced.length} books?`}</StepTitle>
        <ul className="grid gap-2 text-sm">
          {replaced.map((book) => (
            <li key={book.sourceId} className="wrap-anywhere">
              “{book.existing!.title}” ({size(book.existing!)}) moves to Deleted. “{book.title}” from the file ({size(book)}) takes its place.
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-soft">Nothing is erased. You can restore what is in Deleted at any time.</p>
        <Problem>{error}</Problem>
        <StepButtons>
          <Button variant="quiet" disabled={busy} onClick={() => setConfirming(false)}>Go back</Button>
          <Button variant="danger" busy={busy} onClick={add}>{busy ? "Adding" : "Replace and add"}</Button>
        </StepButtons>
      </>
    );
  }

  return (
    <>
      <div className="grid gap-1">
        <StepTitle>What is in this file</StepTitle>
        <p className="text-sm text-ink-soft">Saved on {day(preview.exportedAt)}. Choose what to add.</p>
      </div>
      {preview.books.length === 0 && <p className="text-sm">There are no books in this file.</p>}
      <fieldset disabled={busy} className="min-w-0">
        <legend className="sr-only">Books in this file</legend>
        <ul className="border-t border-line">
          {preview.books.map((book) => (
            <li key={book.sourceId} className="border-b border-line py-3">
              <BookChoice book={book} mode={modeOf(book)} onMode={(mode) => setModes((now) => ({ ...now, [book.sourceId]: mode }))} />
            </li>
          ))}
        </ul>
        {preview.looseEntries > 0 && (
          <label className={`${choiceRow} mt-3`}>
            <input type="checkbox" checked={loose} onChange={(e) => setLoose(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-green touch:mt-0" />
            {preview.looseEntries === 1 ? "Add 1 character or note that belongs to no book" : `Add ${number(preview.looseEntries)} characters and notes that belong to no book`}
          </label>
        )}
      </fieldset>
      {nothing && <p className="text-sm text-ink-soft">Nothing is chosen yet.</p>}
      <Problem>{error}</Problem>
      <StepButtons>
        <Button variant="quiet" disabled={busy} onClick={onBack}>Choose another file</Button>
        <Button busy={busy} disabled={nothing} onClick={() => (replaced.length > 0 ? setConfirming(true) : add())}>
          {busy ? "Adding" : replaced.length > 0 ? "Continue" : "Add to shelf"}
        </Button>
      </StepButtons>
    </>
  );
}

function BookChoice({ book, mode, onMode }: { book: Book; mode: ImportMode; onMode: (mode: ImportMode) => void }) {
  const name = useId();
  const { existing } = book;
  const about = (
    <>
      <span className="block font-serif text-base wrap-anywhere">{book.title}</span>
      <span className="block text-sm text-ink-soft tabular-nums">{size(book)}</span>
    </>
  );

  if (!existing || existing.deleted) {
    return (
      <label className="flex items-start gap-3 touch:min-h-11">
        <input type="checkbox" checked={mode !== "skip"} onChange={(e) => onMode(e.target.checked ? "copy" : "skip")} className="mt-1 size-4 shrink-0 accent-green" />
        <span className="min-w-0">
          {about}
          {existing && <span className="mt-1 block text-sm wrap-anywhere">An earlier copy, “{existing.title}”, is in Deleted. It stays there.</span>}
        </span>
      </label>
    );
  }

  const choices: { mode: ImportMode; label: string; hint: string }[] = [
    { mode: "copy", label: "Keep both", hint: "The one in the file is added as another book." },
    { mode: "replace", label: "Replace", hint: "The one in the file is added, and the one here moves to Deleted. Nothing is erased." },
    { mode: "skip", label: "Skip", hint: "This book is not added." },
  ];
  return (
    <fieldset className="min-w-0">
      <legend>{about}</legend>
      <p className="mt-1 text-sm wrap-anywhere">
        Already on your shelf{existing.title !== book.title && <> as “{existing.title}”</>}: {size(existing)}, changed {day(existing.updatedAt)}.
      </p>
      <div className="mt-2 grid gap-2">
        {choices.map((choice) => (
          <label key={choice.mode} className={choiceRow}>
            <input type="radio" name={name} checked={mode === choice.mode} onChange={() => onMode(choice.mode)} className="mt-0.5 size-4 shrink-0 accent-green touch:mt-0" />
            <span>
              {choice.label}
              <span className="block text-ink-soft">{choice.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
