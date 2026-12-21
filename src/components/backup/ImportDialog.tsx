"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from "react";
import { Button, Dialog } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { fileKind, type Manuscript, readManuscript, UnsupportedFile } from "@/lib/import/read";
import { discardUpload, type Upload, uploadBackup } from "@/lib/import/upload";
import { MAX_MANUSCRIPT_BYTES } from "@/lib/import-limits";
import type { ImportChoices, ImportPreview, ImportResult, ManuscriptImport, Project } from "@/lib/types";
import { BackupStep } from "./import-backup";
import { ManuscriptStep } from "./import-manuscript";
import { alsoText, focusOnMount, Problem, restoredText, shelfText, StepButtons, StepTitle } from "./import-parts";

/** What was added, for the last step and for the page behind the dialog. */
interface Added {
  ids: string[];
  heading: string;
  also: string | null;
  summary: string;
  /** settings or dictionary words changed */
  settings: boolean;
}
type Initial = { importId: string } | { file: File };
type Step =
  | { at: "choose" }
  | { at: "reading" }
  | { at: "uploading"; percent: number }
  | { at: "opening" }
  | { at: "backup"; preview: ImportPreview }
  | { at: "manuscript"; manuscript: Manuscript; fileName: string }
  | { at: "done"; added: Added };

/**
 * Adds books from a file. onDone comes when the writer leaves the result, so the parent can close the dialog there.
 * `summary` says what was added, in full sentences.
 * Closing while a file is being uploaded asks first.
 */
export function ImportDialog({ open, onClose, onDone, initial }: {
  open: boolean;
  onClose: () => void;
  onDone: (projectIds: string[], summary?: string) => void;
  initial?: Initial;
}) {
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState(false);
  /** An upload on the server that nothing was made of yet. */
  const leftover = useRef<string | null>(null);
  const done = useRef<Added | null>(null);

  function leave(opening = false) {
    if (leftover.current) discardUpload(leftover.current);
    leftover.current = null;
    const added = done.current;
    done.current = null;
    setAsking(false);
    setUploading(false);
    if (added) onDone(added.ids, added.summary);
    onClose();
    // The settings page keeps a copy of every setting, and its next change would write the old dictionary back.
    if (added?.settings && !opening && window.location.pathname === "/settings") window.location.reload();
  }

  return (
    <>
      <Dialog
        open={open && !(asking && uploading)}
        title="Import or restore"
        onClose={() => {
          if (!open) return;
          // The dialog has closed by now. The upload goes on behind the question.
          if (uploading) setAsking(true);
          else leave();
        }}
      >
        {open && (
          <ImportSteps
            initial={initial}
            onUploading={setUploading}
            onUpload={(id) => (leftover.current = id)}
            onAdded={(added) => {
              leftover.current = null;
              done.current = added;
            }}
            onLeave={leave}
          />
        )}
      </Dialog>
      <Dialog
        open={open && asking && uploading}
        onClose={() => setAsking(false)}
        title="Stop the upload?"
        footer={
          <>
            <Button variant="quiet" onClick={() => leave()}>Stop uploading</Button>
            <Button onClick={() => setAsking(false)}>Keep uploading</Button>
          </>
        }
      >
        <p className="text-sm">The file has not arrived completely. If you stop now, nothing is added to your shelf.</p>
      </Dialog>
    </>
  );
}

/** The server found something wrong with the file itself. Sending it again would not help. */
const isDamaged = (caught: unknown) => caught instanceof ApiError && caught.code === "invalid";

const UNSURE = "The connection dropped while this was being added. Look on your shelf first: if the book is not there, try again.";

function ImportSteps({ initial, onUploading, onUpload, onAdded, onLeave }: {
  initial?: Initial;
  onUploading: (uploading: boolean) => void;
  onUpload: (id: string | null) => void;
  onAdded: (added: Added) => void;
  onLeave: (opening?: boolean) => void;
}) {
  const [step, setStep] = useState<Step>({ at: initial ? "reading" : "choose" });
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(initial && "file" in initial ? initial.file : null);
  const [canRetry, setCanRetry] = useState(true);
  const [adding, setAdding] = useState(false);
  /** An upload that was made elsewhere, by a file from Google Drive. */
  const sentId = initial && "importId" in initial ? initial.importId : null;
  const work = useRef<AbortController | null>(null);
  const upload = useRef<Upload>({ id: null, received: 0 });

  /** Runs one piece of work. What was running before is stopped, and a failure leads back to the file that was chosen. */
  async function run(act: (signal: AbortSignal) => Promise<Step>) {
    work.current?.abort();
    const controller = (work.current = new AbortController());
    const { signal } = controller;
    try {
      const next = await act(signal);
      signal.throwIfAborted();
      setError(null);
      setStep(next);
    } catch (caught) {
      if (signal.aborted) return;
      refuse(caught);
    }
    onUploading(false);
  }

  function refuse(caught: unknown) {
    const { message } = caught as Error;
    setError(isDamaged(caught) ? `${message} Your books here are not changed. Try an older backup.` : message);
    setCanRetry(!(caught instanceof UnsupportedFile || isDamaged(caught)));
    setStep({ at: "choose" });
  }

  const preview = async (id: string, signal: AbortSignal): Promise<Step> => {
    upload.current.id = id;
    onUpload(id);
    try {
      return { at: "backup", preview: await api<ImportPreview>(`/api/imports/${id}/preview`, { method: "POST", signal }) };
    } catch (caught) {
      // The server cleared a file it can't use, so trying again has to send it again.
      if (id !== sentId && caught instanceof ApiError && caught.code !== "offline" && caught.code !== "server") upload.current = { id: null, received: 0 };
      throw caught;
    }
  };

  const read = (chosen: File) =>
    run(async (signal) => {
      if (fileKind(chosen.name) !== "longhand") return { at: "manuscript", manuscript: await readManuscript(chosen, signal), fileName: chosen.name };
      const progress = (received: number) => {
        onUpload(upload.current.id);
        if (!signal.aborted) setStep({ at: "uploading", percent: Math.floor((received / chosen.size) * 100) });
      };
      onUploading(true);
      progress(upload.current.received);
      const id = await uploadBackup(chosen, upload.current, signal, progress);
      onUploading(false);
      setStep({ at: "opening" });
      return preview(id, signal);
    });

  function choose(chosen: File) {
    dropUpload();
    setFile(chosen);
    setError(null);
    setStep({ at: "reading" });
    void read(chosen);
  }

  function dropUpload() {
    if (upload.current.id) discardUpload(upload.current.id);
    upload.current = { id: null, received: 0 };
    onUpload(null);
  }

  function retry() {
    setError(null);
    setStep({ at: "reading" });
    if (file) void read(file);
    else if (sentId) void run((signal) => preview(sentId, signal));
  }

  function back() {
    work.current?.abort();
    dropUpload();
    onUploading(false);
    setFile(null);
    setError(null);
    setStep({ at: "choose" });
  }

  const start = useEffectEvent(() => {
    if (file) void read(file);
    else if (sentId) void run((signal) => preview(sentId, signal));
  });
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    queueMicrotask(() => start());
    return () => {
      here.current = false;
      work.current?.abort();
    };
  }, []);

  const uploading = step.at === "uploading";
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  /** The writer's choices stay on the page while this runs and when it fails. */
  async function add(send: () => Promise<Added>) {
    setAdding(true);
    setError(null);
    try {
      const added = await send();
      onAdded(added);
      // Closed while the server was still adding: the parent hears of it now.
      if (!here.current) onLeave();
      setStep({ at: "done", added });
    } catch (caught) {
      if (step.at === "backup" && isDamaged(caught)) refuse(caught);
      else setError(caught instanceof ApiError && caught.code === "offline" ? UNSURE : (caught as Error).message);
    }
    setAdding(false);
  }

  const addBackup = (from: ImportPreview, choice: ImportChoices) =>
    add(async () => {
      // Closing now must not clear away the file the server is reading.
      onUpload(null);
      const result = await api<ImportResult>(`/api/imports/${from.id}/confirm`, { body: choice }).catch((caught) => {
        onUpload(from.id);
        throw caught;
      });
      upload.current = { id: null, received: 0 };
      if (result.theme) {
        // As SavedTheme does: seen at once, and saved once more for the cookie that the first paint needs.
        document.documentElement.dataset.theme = result.theme;
        api("/api/preferences", { method: "PATCH", body: { theme: result.theme } }).catch(() => {});
      }
      const { books } = result;
      const only = books.length === 1 ? books[0] : null;
      const summary = restoredText(result);
      return {
        ids: result.projectIds,
        heading: only ? `“${only.title}” is ${only.archived ? "archived" : "on your shelf"}` : (shelfText(books) ?? "Done"),
        also: books.length > 0 ? alsoText(result) : summary,
        summary,
        settings: result.settings || result.dictionaryWords > 0,
      };
    });

  const addManuscript = (book: ManuscriptImport) =>
    add(async () => {
      const body = new Blob([JSON.stringify(book)], { type: "application/json" });
      if (body.size > MAX_MANUSCRIPT_BYTES) throw new Error("This book is too large to add in one go. Split the file in two and add each half.");
      const project = await api<Project>("/api/imports/manuscript", { body });
      const heading = `“${project.title}” is on your shelf`;
      return { ids: [project.id], heading, also: null, summary: `${heading}.`, settings: false };
    });

  switch (step.at) {
    case "choose":
      return <ChooseFile file={file} error={error} onChoose={choose} onRetry={canRetry ? retry : undefined} onCancel={() => onLeave()} />;
    case "reading":
    case "opening":
      return (
        <>
          <StepTitle>{step.at === "reading" ? "Reading the file" : "Looking at what is in the file"}</StepTitle>
          <p role="status" className="text-sm text-ink-soft">This can take a moment for a long book.</p>
          <StepButtons><Button variant="quiet" onClick={back}>Cancel</Button></StepButtons>
        </>
      );
    case "uploading":
      return (
        <>
          <StepTitle>Uploading {file?.name}</StepTitle>
          <div
            role="progressbar"
            aria-label="Upload"
            aria-valuenow={step.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 overflow-hidden rounded-sm border border-line-strong"
          >
            <div
              className="h-full bg-green transition-[width] duration-150 ease-out motion-reduce:transition-none forced-colors:bg-[CanvasText]"
              style={{ width: `${step.percent}%` }}
            />
          </div>
          <p className="text-sm text-ink-soft tabular-nums">{step.percent}% uploaded. Nothing is added until you have seen what is in the file.</p>
          <StepButtons><Button variant="quiet" onClick={back}>Cancel upload</Button></StepButtons>
        </>
      );
    case "backup":
      return (
        <BackupStep
          preview={step.preview}
          busy={adding}
          error={error}
          onAdd={(choice) => void addBackup(step.preview, choice)}
          onBack={back}
          onCancel={() => onLeave()}
        />
      );
    case "manuscript":
      return (
        <ManuscriptStep
          manuscript={step.manuscript}
          fileName={step.fileName}
          busy={adding}
          error={error}
          onAdd={(book) => void addManuscript(book)}
          onBack={back}
          onCancel={() => onLeave()}
        />
      );
    case "done": {
      const { ids, heading, also } = step.added;
      const opens = ids.length === 1 ? ids[0] : null;
      return (
        <>
          <StepTitle>{heading}</StepTitle>
          {also && <p className="text-sm">{also}</p>}
          <StepButtons>
            <Button variant={opens ? "quiet" : "primary"} onClick={() => onLeave()}>Done</Button>
            {opens && (
              <Link
                href={`/projects/${opens}`}
                onClick={() => onLeave(true)}
                className="inline-flex h-9 items-center rounded-sm bg-green px-3.5 text-sm font-medium text-green-ink hover:bg-green/90 touch:h-11"
              >
                Open the book
              </Link>
            )}
          </StepButtons>
        </>
      );
    }
  }
}

function ChooseFile({ file, error, onChoose, onRetry, onCancel }: {
  file: File | null;
  error: string | null;
  onChoose: (file: File) => void;
  onRetry?: () => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const dragged = (inside: boolean) => (event: DragEvent) => {
    event.preventDefault();
    setOver(inside);
  };

  return (
    <div
      onDragOver={dragged(true)}
      onDragLeave={dragged(false)}
      onDrop={(event) => {
        dragged(false)(event);
        const dropped = event.dataTransfer.files[0];
        if (dropped) onChoose(dropped);
      }}
      className="grid gap-4"
    >
      <p className="text-sm">Add a Longhand backup, or a book from a Word, Markdown or plain text file. You see what is in it before anything is added.</p>
      <div className={`grid justify-items-center gap-3 rounded-sm border border-dashed px-4 py-6 text-center ${over ? "border-green bg-green-wash" : "border-line-strong"}`}>
        {file && <p className="text-sm wrap-anywhere">{file.name}</p>}
        <Problem>{error}</Problem>
        <div className="flex flex-wrap justify-center gap-2">
          {error && onRetry && <Button ref={focusOnMount} onClick={onRetry}>Try again</Button>}
          <Button ref={error && onRetry ? undefined : focusOnMount} variant={error && onRetry ? "outline" : "primary"} onClick={() => input.current?.click()}>
            {file || error ? "Choose another file" : "Choose a file"}
          </Button>
        </div>
        <p className="text-sm text-ink-soft">{over ? "Drop the file here." : "Or drop one here. Use .longhand, .docx, .md or .txt."}</p>
      </div>
      {/* No accept list: a file that can't be read gets an answer that says what to do instead. */}
      <input
        ref={input}
        type="file"
        className="hidden"
        aria-label="File to import"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen) onChoose(chosen);
        }}
      />
      <StepButtons><Button variant="quiet" onClick={onCancel}>Cancel</Button></StepButtons>
    </div>
  );
}
