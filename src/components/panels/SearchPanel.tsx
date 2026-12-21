"use client";

import type { Editor as TiptapEditor } from "@tiptap/core";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Dialog, Field, IconButton, Input, Switch, useToast, type ToastOptions } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { sessions } from "@/lib/manuscript/browser";
import type { SearchHit, SearchOptions } from "@/lib/types";
import { localDay } from "@/lib/words";

interface Props {
  projectId: string;
  editor: TiptapEditor | null;
  /** the open draft */
  documentId: string | null;
  /**
   * Opens a chapter at its primary draft, the one a whole-book search reads. `occurrence` is the chosen match, counted from
   * 0 inside that chapter. The panel itself goes to it once the chapter's editor is there.
   */
  onOpenNode(id: string, occurrence?: number): void;
  onReplaced(nodeIds: string[]): void;
  /** Sends the editor's latest text to the server. Rejects if it could not be saved. */
  onBeforeReplace?(): Promise<void>;
  onClose?(): void;
  /** What was selected in the text when the writer asked to search. */
  selectedText?: string;
}

type Scope = "chapter" | "book";
interface Counter {
  count: number;
  index: number;
}
interface BookState {
  key: string;
  hits: SearchHit[];
  failed: boolean;
  /** set when the latest text could not be saved before searching */
  unsaved?: boolean;
}

const MAX_QUERY = 200;
const NO_COUNT: Counter = { count: 0, index: 0 };
const SCOPE_LABEL: Record<Scope, string> = { chapter: "This chapter", book: "Whole book" };
const UNSAVED = "Your latest text could not be saved, so the results may be out of date. Try again.";
const UNSAVED_REPLACE = "Your latest text could not be saved, so nothing was replaced. Try again.";
const UNSAVED_UNDO = "Your latest text could not be saved, so nothing was undone.";
const SEARCH_FAILED = "Search failed. Check the connection, then try again.";

const places = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
/** A selection of a few words is something to search for. A long one, or one over several paragraphs, is not. */
function asQuery(selected = "") {
  const text = selected.trim();
  return text.length > MAX_QUERY || text.includes("\n") ? "" : text;
}

export function SearchPanel({
  projectId, editor, documentId, onOpenNode, onReplaced, onBeforeReplace, onClose, selectedText,
}: Props) {
  const toast = useToast();
  const [scope, setScope] = useState<Scope>("chapter");
  const [query, setQuery] = useState(() => asQuery(selectedText));
  const [taken, setTaken] = useState(selectedText);
  const [replacement, setReplacement] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [counter, setCounter] = useState<Counter>(NO_COUNT);
  const [run, setRun] = useState(0);
  const [book, setBook] = useState<BookState | null>(null);
  const [skipped, setSkipped] = useState<{ key: string; ids: string[] }>({ key: "", ids: [] });
  // The result that was chosen last. A new object each time, so choosing it again goes to it again.
  const [chosenHit, setChosenHit] = useState<{ key: string; documentId: string; occurrence: number } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  // Set before the dialog closes; the toast waits for onClose so a modal's inert page can't hide it.
  const pendingToast = useRef<{ message: string; options?: ToastOptions } | null>(null);

  if (selectedText !== taken) {
    setTaken(selectedText);
    if (asQuery(selectedText)) setQuery(asQuery(selectedText));
  }

  // Results only count for the search that produced them, so a stale list never shows.
  const searchKey = JSON.stringify([projectId, run, query, matchCase, wholeWord]);
  const current = book?.key === searchKey ? book : null;
  const unchecked = skipped.key === searchKey ? skipped.ids : [];
  const chosen = current?.hits.filter((hit) => !unchecked.includes(hit.nodeId)) ?? [];
  const total = chosen.reduce((sum, hit) => sum + hit.count, 0);
  const chapters = chosen.length;
  const chapterWord = chapters === 1 ? "chapter" : "chapters";
  const nothing = `Nothing found for "${query}".${matchCase || wholeWord ? " Try turning off Match case or Whole words." : ""}`;

  // Read by the always-mounted status line, so screen readers hear each outcome once.
  const found = current?.hits ?? [];
  let status = "";
  if (query && scope === "chapter" && editor) status = counter.count ? `${places(counter.count, "place")} in this chapter` : nothing;
  else if (query && scope === "book")
    status = !current
      ? "Searching the book"
      : current.failed
        ? "Search failed"
        : found.length
          ? `${places(found.reduce((sum, hit) => sum + hit.count, 0), "place")} in ${places(found.length, "chapter")}`
          : nothing;

  useEffect(() => {
    if (!editor) return;
    // The same object when nothing changed, or every key would draw all the book's results again.
    const sync = () =>
      setCounter((old) => {
        const next = readCounter(editor);
        return next.count === old.count && next.index === old.index ? old : next;
      });
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor]);

  const target = scope === "book" && chosenHit?.key === searchKey && chosenHit.documentId === documentId ? chosenHit : null;
  useEffect(() => {
    if (!editor || (scope !== "chapter" && !target)) return;
    editor.commands.setSearch(query ? { query, matchCase, wholeWord } : null);
    if (target) editor.commands.goToMatch(target.occurrence);
    return () => {
      if (!editor.isDestroyed) editor.commands.setSearch(null);
    };
  }, [editor, scope, documentId, query, matchCase, wholeWord, target]);

  // Reads the latest prop without re-running the search when the parent re-renders.
  const saveFirst = useEffectEvent(() => onBeforeReplace?.() ?? Promise.resolve());

  useEffect(() => {
    if (scope !== "book" || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        await saveFirst();
      } catch {
        if (!controller.signal.aborted) setBook({ key: searchKey, hits: [], failed: true, unsaved: true });
        return;
      }
      try {
        const hits = await api<SearchHit[]>(`/api/projects/${projectId}/search`, {
          method: "POST",
          body: { query, matchCase, wholeWord },
          signal: controller.signal,
        });
        setBook({ key: searchKey, hits, failed: false });
      } catch {
        if (!controller.signal.aborted) setBook({ key: searchKey, hits: [], failed: true });
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scope, projectId, query, matchCase, wholeWord, searchKey]);

  function onEscape(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || !onClose) return;
    // Or the browser would empty the Find field first, and the drawer on a phone would close a second time.
    event.preventDefault();
    onClose();
  }

  function onFindKey(event: KeyboardEvent<HTMLInputElement>) {
    onEscape(event);
    if (event.key !== "Enter" || scope !== "chapter" || !editor) return;
    if (event.shiftKey) editor.commands.previousMatch();
    else editor.commands.nextMatch();
  }

  function toggleChapter(nodeId: string) {
    setSkipped((prev) => {
      const ids = prev.key === searchKey ? prev.ids : [];
      return { key: searchKey, ids: ids.includes(nodeId) ? ids.filter((id) => id !== nodeId) : [...ids, nodeId] };
    });
  }

  function openReplaceDialog() {
    setReplaceError(null);
    setConfirming(true);
  }

  async function replaceAll() {
    setReplacing(true);
    let saved = false;
    try {
      await onBeforeReplace?.();
      saved = true;
      const what = { query, matchCase, wholeWord, replacement };
      const result = await api<{ changes: number; nodeIds: string[] }>(`/api/projects/${projectId}/replace`, {
        method: "POST",
        body: { ...what, nodeIds: chosen.map((hit) => hit.nodeId), day: localDay() },
      });
      const changed = chosen.filter((hit) => result.nodeIds.includes(hit.nodeId));
      pendingToast.current = {
        message: `Replaced ${result.changes} in ${places(changed.length, "chapter")}`,
        options: changed.length > 0 ? { action: { label: "Undo", run: () => void undoReplace(what, changed) } } : undefined,
      };
      setConfirming(false);
      onReplaced(result.nodeIds);
      setRun((n) => n + 1);
    } catch (error) {
      // Inside the dialog: a toast fired now would sit in the modal's inert page.
      setReplaceError(!saved ? UNSAVED_REPLACE : error instanceof ApiError ? error.message : "Replace failed. Try again.");
    } finally {
      setReplacing(false);
    }
  }

  async function undoReplace(what: SearchOptions & { replacement: string }, changed: SearchHit[]) {
    let saved = false;
    try {
      // The server leaves out chapters that were changed since, so it has to know the latest text.
      await onBeforeReplace?.();
      saved = true;
      const { nodeIds } = await api<{ nodeIds: string[] }>(`/api/projects/${projectId}/replace/undo`, {
        method: "POST",
        body: { ...what, nodeIds: changed.map((hit) => hit.nodeId), day: localDay() },
      });
      const left = changed.length - nodeIds.length;
      const undone = nodeIds.length > 0 ? `Undone in ${places(nodeIds.length, "chapter")}.` : "Nothing was undone.";
      toast(left === 0 ? undone : `${undone} ${places(left, "chapter")} changed since then and ${left === 1 ? "was" : "were"} left alone.`);
      // The writer may have opened another chapter since the message came, so each one fetches its own text.
      await Promise.all(changed.map((hit) => sessions().view(hit.documentId).pull().catch(() => {})));
      onReplaced(nodeIds);
      setRun((n) => n + 1);
    } catch (error) {
      toast(!saved ? UNSAVED_UNDO : error instanceof ApiError ? error.message : "The undo failed.", {
        tone: "error",
        action: { label: "Try again", run: () => void undoReplace(what, changed) },
      });
    }
  }

  let results: ReactNode;
  let hits: ReactNode = null;
  if (scope === "chapter") {
    results = !editor ? (
      <Note>Open a chapter to search it.</Note>
    ) : !query ? (
      <Note>Type a word or phrase to find it in this chapter. Enter goes to the next match.</Note>
    ) : counter.count === 0 ? (
      <Note>{nothing}</Note>
    ) : (
      <ChapterCount counter={counter} onPrevious={() => editor.commands.previousMatch()} onNext={() => editor.commands.nextMatch()} />
    );
  } else if (!query) {
    results = <Note>Type a word or phrase to search every chapter in the book.</Note>;
  } else if (!current) {
    results = <Note>Searching the book...</Note>;
  } else if (current.failed) {
    results = (
      <div className="flex flex-col items-start gap-2">
        <Note>{current.unsaved ? UNSAVED : SEARCH_FAILED}</Note>
        <Button variant="quiet" size="sm" onClick={() => setRun((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  } else if (current.hits.length === 0) {
    results = <Note>{nothing}</Note>;
  } else {
    results = <Note>{status}</Note>;
    hits = <BookResults hits={current.hits} unchecked={unchecked} onToggle={toggleChapter} onChoose={chooseHit} />;
  }

  function chooseHit({ nodeId, documentId }: SearchHit, occurrence: number) {
    setChosenHit({ key: searchKey, documentId, occurrence });
    onOpenNode(nodeId, occurrence);
  }

  return (
    <div className="flex flex-col gap-5">
      <p role="status" className="sr-only">
        {status}
      </p>
      <div className="flex gap-4 border-b border-line">
        {(Object.keys(SCOPE_LABEL) as Scope[]).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={scope === item}
            onClick={() => setScope(item)}
            className={`-mb-px inline-flex items-center border-b-2 pb-2 text-sm touch:min-h-11 ${
              scope === item ? "border-ink text-ink" : "border-transparent text-ink-soft hover:text-ink"
            }`}
          >
            {SCOPE_LABEL[item]}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <Field label="Find">
          <Input type="search" value={query} maxLength={MAX_QUERY} onChange={(e) => setQuery(e.target.value)} onKeyDown={onFindKey} />
        </Field>
        {/* Right under the field: on a phone the rest is below the edge of the drawer. */}
        {results}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Switch checked={matchCase} onChange={setMatchCase} label="Match case" />
          <Switch checked={wholeWord} onChange={setWholeWord} label="Whole words" />
        </div>
        <div>
          <Button variant="quiet" size="sm" aria-expanded={showReplace} onClick={() => setShowReplace((on) => !on)}>
            {showReplace ? "Hide replace" : "Show replace"}
          </Button>
        </div>
      </div>

      {showReplace && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Field label="Replace with">
            <Input value={replacement} maxLength={2000} onChange={(e) => setReplacement(e.target.value)} onKeyDown={onEscape} />
          </Field>
          {scope === "chapter" ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={!editor || !query || counter.count === 0}
                onClick={() => editor?.commands.replaceCurrent(replacement)}
              >
                Replace this
              </Button>
              <Button
                variant="outline"
                disabled={!editor || !query || counter.count === 0}
                onClick={() => editor?.commands.replaceAllMatches(replacement)}
              >
                {counter.count ? `Replace all ${counter.count}` : "Replace all"}
              </Button>
            </div>
          ) : (
            <Button variant="primary" disabled={chapters === 0} onClick={openReplaceDialog}>
              {`Replace ${total} in ${chapters} ${chapterWord}`}
            </Button>
          )}
        </div>
      )}

      {hits && <div className="border-t border-line pt-4">{hits}</div>}

      <Dialog
        open={confirming}
        onClose={() => {
          setConfirming(false);
          if (pendingToast.current) toast(pendingToast.current.message, pendingToast.current.options);
          pendingToast.current = null;
        }}
        title="Replace in chapters"
        footer={
          <>
            <Button variant="quiet" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="primary" busy={replacing} onClick={replaceAll}>
              {`Replace ${total} in ${chapters} ${chapterWord}`}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <p>
            {`${total} ${total === 1 ? "match" : "matches"} of "${query}" will be replaced with ${
              replacement ? `"${replacement}"` : "nothing"
            } in ${chapters} ${chapterWord}.`}
          </p>
          <p className="text-ink-soft">Each chapter’s current version is saved first, so you can restore it from Versions.</p>
          {replaceError && (
            <p role="alert" className="text-danger">
              {replaceError}
            </p>
          )}
        </div>
      </Dialog>
    </div>
  );
}

function readCounter(editor: TiptapEditor): Counter {
  const { count, index } = (editor.storage.searchHighlight ?? NO_COUNT) as Counter;
  return { count, index };
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-ink-soft">{children}</p>;
}

function ChapterCount({ counter, onPrevious, onNext }: { counter: Counter; onPrevious(): void; onNext(): void }) {
  return (
    <div className="flex items-center justify-between">
      <p className="text-sm tabular-nums">{`${counter.index + 1} of ${counter.count}`}</p>
      <div className="flex gap-1">
        <IconButton label="Previous match" onClick={onPrevious}>
          <ChevronUp size={18} strokeWidth={1.75} />
        </IconButton>
        <IconButton label="Next match" onClick={onNext}>
          <ChevronDown size={18} strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  );
}

function BookResults({
  hits,
  unchecked,
  onToggle,
  onChoose,
}: {
  hits: SearchHit[];
  unchecked: string[];
  onToggle(nodeId: string): void;
  onChoose(hit: SearchHit, occurrence: number): void;
}) {
  return (
    <ul className="flex flex-col">
      {hits.map((hit) => (
        <li key={hit.nodeId} className="border-b border-line py-4 last:border-b-0 touch:py-2">
          <label className="flex items-center gap-3 text-sm font-medium touch:min-h-11">
            <input
              type="checkbox"
              checked={!unchecked.includes(hit.nodeId)}
              onChange={() => onToggle(hit.nodeId)}
              className="size-4 accent-green"
            />
            <span className="min-w-0 flex-1 truncate">{hit.nodeTitle}</span>
            <span className="tabular-nums text-ink-soft">{hit.count}</span>
          </label>
          <ul className="mt-2 flex flex-col gap-1">
            {/* The excerpts are the chapter's first matches, so their index is the match's number. */}
            {hit.excerpts.map((excerpt, index) => (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => onChoose(hit, index)}
                  className="flex w-full items-center rounded-sm py-1 text-left font-serif text-sm leading-6 text-ink-soft hover:text-ink touch:min-h-11"
                >
                  {/* One child, or the flex row would drop the spaces around the match. */}
                  <span>
                    {excerpt.text.slice(0, excerpt.start)}
                    <mark className="bg-mark text-ink">{excerpt.text.slice(excerpt.start, excerpt.end)}</mark>
                    {excerpt.text.slice(excerpt.end)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
