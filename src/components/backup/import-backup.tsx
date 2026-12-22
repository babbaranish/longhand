"use client";

import { type ReactNode, useId, useState } from "react";
import { counted } from "@/components/shelf/format";
import { Button } from "@/components/ui";
import type { ImportChoices, ImportMode, ImportPreview } from "@/lib/types";
import { choiceRow, looseText, Problem, StepButtons, StepTitle } from "./import-parts";

type Book = ImportPreview["books"][number];
type Existing = NonNullable<Book["existing"]>;

const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { dateStyle: "medium" });
const size = (book: { words: number; chapters?: number }) =>
  [counted(book.words, "word"), book.chapters !== undefined && counted(book.chapters, "chapter")].filter(Boolean).join(", ");
const now = (existing: Existing) => `${size(existing)}, changed ${day(existing.updatedAt)}`;
const alsoIn = ({ drafts, versions, characters, notes, pictures }: Book["also"]) =>
  Object.entries({ "other draft": drafts, version: versions, character: characters, note: notes, picture: pictures })
    .filter(([, count]) => count > 0)
    .map(([thing, count]) => counted(count, thing))
    .join(", ");

const onShelf = (book: Book) => book.existing !== null && !book.existing.deleted;
/** On the shelf in the backup and here, but not alike. */
const isChanged = (book: Book) => onShelf(book) && !book.deleted && !book.existing!.same;

/** With the book that was shown as the one to replace, so that never another one goes. */
export const choiceOf = (book: Book, mode: ImportMode): ImportChoices["books"][number] => ({
  sourceId: book.sourceId,
  mode,
  ...(mode === "replace" && { existingId: book.existing?.id }),
});

/** What a Longhand file holds, and what to do with each of its books. */
export function BackupStep({ preview, busy, error, onAdd, onBack, onCancel }: {
  preview: ImportPreview;
  busy: boolean;
  error: string | null;
  onAdd: (choice: ImportChoices) => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  /** For every changed book that has no choice of its own. */
  const [all, setAll] = useState<ImportMode>("replace");
  const [modes, setModes] = useState<Record<string, ImportMode>>({});
  const [loose, setLoose] = useState(true);
  const [settings, setSettings] = useState(preview.settings && preview.firstUse);
  const [confirming, setConfirming] = useState(false);
  const modeOf = (book: Book): ImportMode => modes[book.sourceId] ?? (isChanged(book) ? all : book.deleted || onShelf(book) ? "skip" : "copy");

  const replaced = preview.books.filter((book) => modeOf(book) === "replace");
  const extras = [
    loose && preview.looseGoals > 0 && `${counted(preview.looseGoals, "goal")} for all books`,
    preview.dictionaryWords > 0 && counted(preview.dictionaryWords, "dictionary word"),
  ].filter(Boolean);
  const nothing = preview.books.every((book) => modeOf(book) === "skip") && !(loose && preview.looseEntries > 0) && !settings && extras.length === 0;
  // Asked for even without notes or characters: the goals for every book come with them, and would be lost without a word.
  const add = () => onAdd({ books: preview.books.map((book) => choiceOf(book, modeOf(book))), looseEntries: loose, settings });

  if (confirming) {
    return (
      <>
        <StepTitle>{replaced.length === 1 ? `Replace “${replaced[0].existing!.title}”?` : `Replace ${replaced.length} books?`}</StepTitle>
        <ul className="grid gap-2 text-sm">
          {replaced.map((book) => (
            <li key={book.sourceId} className="wrap-anywhere">
              “{book.existing!.title}” ({now(book.existing!)}) moves to Deleted. “{book.title}” from the file ({size(book)}) takes its place.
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

  function chooseAll(mode: ImportMode) {
    setAll(mode);
    // The books that were changed follow. A choice for any other book stays.
    const changed = new Set(preview.books.filter(isChanged).map((book) => book.sourceId));
    setModes((own) => Object.fromEntries(Object.entries(own).filter(([id]) => !changed.has(id))));
  }
  const list = (books: Book[]) => (
    <ul className="border-t border-line">
      {books.map((book) => (
        <li key={book.sourceId} className="border-b border-line py-3">
          <BookChoice book={book} mode={modeOf(book)} onMode={(mode) => setModes((own) => ({ ...own, [book.sourceId]: mode }))} />
        </li>
      ))}
    </ul>
  );
  const shelved = preview.books.filter((book) => !book.deleted);
  const deleted = preview.books.filter((book) => book.deleted);

  return (
    <>
      <div className="grid gap-1">
        <StepTitle>What is in this file</StepTitle>
        <p className="text-sm text-ink-soft">Saved on {day(preview.exportedAt)}. Choose what to add.</p>
      </div>
      {preview.books.length === 0 && <p className="text-sm">There are no books in this file.</p>}
      {/* A single book has the same choice right below its title. */}
      {shelved.length > 1 && shelved.some(isChanged) && (
        <fieldset disabled={busy} className="grid min-w-0 gap-2">
          <legend className="mb-2 text-sm font-medium">Some of these books are already on your shelf</legend>
          <Choice kind="radio" name="all" checked={all === "replace"} onChange={() => chooseAll("replace")} hint="The ones here now move to Deleted. Nothing is erased.">
            Put my books back as they were in this backup
          </Choice>
          <Choice kind="radio" name="all" checked={all === "copy"} onChange={() => chooseAll("copy")} hint="The ones here now stay as they are.">
            Add them as copies
          </Choice>
        </fieldset>
      )}
      {shelved.length > 0 && (
        <fieldset disabled={busy} className="min-w-0">
          <legend className="sr-only">Books in this file</legend>
          {list(shelved)}
        </fieldset>
      )}
      {deleted.length > 0 && (
        <fieldset disabled={busy} className="min-w-0">
          <legend className="mb-2 text-sm">
            <span className="block font-medium">In Deleted when this backup was made</span>
            <span className="block text-ink-soft">Choose one to have it back on your shelf.</span>
          </legend>
          {list(deleted)}
        </fieldset>
      )}
      {(preview.looseEntries > 0 || preview.settings) && (
        <fieldset disabled={busy} className="grid min-w-0 gap-2">
          <legend className="sr-only">What else is in this file</legend>
          {preview.looseEntries > 0 && (
            <Choice kind="checkbox" checked={loose} onChange={setLoose}>
              Add {looseText(preview.looseEntries)} that {preview.looseEntries === 1 ? "belongs" : "belong"} to no book
            </Choice>
          )}
          {preview.settings && (
            <Choice kind="checkbox" checked={settings} onChange={setSettings} hint="Theme, text size, daily goal, shortcuts and the like. They take the place of the ones here.">
              Also bring back my settings
            </Choice>
          )}
        </fieldset>
      )}
      {extras.length > 0 && <p className="text-sm text-ink-soft">Not here yet, so added too: {extras.join(", ")}.</p>}
      {nothing && <p className="text-sm text-ink-soft">Nothing is chosen yet.</p>}
      <Problem>{error}</Problem>
      <StepButtons>
        <Button variant="quiet" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button variant="quiet" disabled={busy} onClick={onBack}>Choose another file</Button>
        <Button busy={busy} disabled={nothing} onClick={() => (replaced.length > 0 ? setConfirming(true) : add())}>
          {busy ? "Adding" : replaced.length > 0 ? "Continue" : "Add to shelf"}
        </Button>
      </StepButtons>
    </>
  );
}

function Choice({ kind, name, checked, hint, onChange, children }: {
  kind: "radio" | "checkbox";
  name?: string;
  checked: boolean;
  hint?: string;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className={choiceRow}>
      <input type={kind} name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-green touch:mt-0" />
      <span>
        {children}
        {hint && <span className="block text-ink-soft">{hint}</span>}
      </span>
    </label>
  );
}

function BookChoice({ book, mode, onMode }: { book: Book; mode: ImportMode; onMode: (mode: ImportMode) => void }) {
  const name = useId();
  const { existing } = book;
  const also = alsoIn(book.also);
  const about = (
    <>
      <span className="block font-serif text-base wrap-anywhere">{book.title}</span>
      <span className="block text-sm text-ink-soft tabular-nums">{size(book)}</span>
      {also && <span className="block text-sm text-ink-soft tabular-nums">{also}</span>}
    </>
  );

  if (!existing || existing.deleted) {
    return (
      <label className="flex items-start gap-3 touch:min-h-11">
        <input type="checkbox" checked={mode !== "skip"} onChange={(e) => onMode(e.target.checked ? "copy" : "skip")} className="mt-1 size-4 shrink-0 accent-green" />
        <span className="min-w-0">
          {about}
          {existing && (
            <span className="mt-1 block text-sm wrap-anywhere">
              An earlier copy, “{existing.title}”, is in Deleted: {now(existing)}. It stays there.
            </span>
          )}
        </span>
      </label>
    );
  }

  const choices: { mode: ImportMode; label: string; hint: string }[] = [
    { mode: "replace", label: "Replace", hint: "The one in the file is added, and the one here moves to Deleted. Nothing is erased." },
    { mode: "copy", label: "Keep both", hint: "The one in the file is added as another book." },
    { mode: "skip", label: "Skip", hint: "This book is not added." },
  ];
  return (
    <fieldset className="min-w-0">
      <legend>{about}</legend>
      <p className="mt-1 text-sm wrap-anywhere">
        {existing.same && <span className="block font-medium">Same as now</span>}
        Already on your shelf{existing.title !== book.title && <> as “{existing.title}”</>}: {now(existing)}.
      </p>
      <div className="mt-2 grid gap-2">
        {choices.map((choice) => (
          <Choice key={choice.mode} kind="radio" name={name} checked={mode === choice.mode} onChange={() => onMode(choice.mode)} hint={choice.hint}>
            {choice.label}
          </Choice>
        ))}
      </div>
    </fieldset>
  );
}
