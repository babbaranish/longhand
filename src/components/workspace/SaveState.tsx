"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { SaveStatus } from "@/components/ui/SaveStatus";
import { useLiveStats } from "@/lib/manuscript/live-stats";
import { useDocument } from "@/lib/manuscript/use-document";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import { useOtherSaves } from "./other-saves";
import { joinSaves } from "./state";
import type { TreeQueue } from "./tree-queue";

// Each part here listens to the open chapter by itself, so saving and counting redraw a few words and nothing else.

/** For the bar: the reason of a failure does not fit there and belongs in a SaveNotice below it. */
const IN_BAR = "*:data-reason:hidden";

/**
 * How far everything is saved, and the open draft's numbers while typing. `storedProjectWords` is the book's count as the
 * server last gave it, `storedWords` the part of it that is this draft's: only a chapter's primary draft has one.
 */
export function SaveState({ info, documentId, storedProjectWords, storedWords }: {
  info: SaveInfo;
  documentId: string | null;
  storedProjectWords: number;
  storedWords: number | null;
}) {
  return (
    <div className="flex items-center gap-4 text-xs text-ink-soft">
      {/* In calm moments the bar fades, but not with trouble in it. */}
      <div data-trouble={info.phase === "failed" || !!info.warning || undefined}><SaveStatus info={info} className={IN_BAR} /></div>
      <LiveCounts documentId={documentId} storedProjectWords={storedProjectWords} storedWords={storedWords} />
    </div>
  );
}

/** Apart from the status, because this redraws on every key. */
function LiveCounts({ documentId, storedProjectWords, storedWords }: {
  documentId: string | null;
  storedProjectWords: number;
  storedWords: number | null;
}) {
  const stats = useLiveStats(documentId);
  const book = storedProjectWords + (stats && storedWords !== null ? stats.words - storedWords : 0);
  if (!stats) return <p className="shrink-0 whitespace-nowrap tabular-nums">{`${counted(book)} in the book`}</p>;
  return (
    <p className="shrink-0 whitespace-nowrap tabular-nums">
      {counted(stats.words)}
      <span className="max-2xl:hidden">{`, ${counted(stats.characters, "character")}, ${counted(stats.paragraphs, "paragraph")}`}</span>
      <span className="max-xl:hidden">{`, ${format.format(book)} in the book`}</span>
    </p>
  );
}

/** For focus mode: nothing, unless something is wrong or the writer asked for a save. */
export function SaveTrouble({ info }: { info: SaveInfo }) {
  const shown = info.phase === "failed" || info.warning || (info.phase === "saved" && info.manual);
  return shown ? <div data-trouble><SaveStatus info={info} className={IN_BAR} /></div> : null;
}

/**
 * What the bar has no room for: why saving fails, or what else the writer should know. It comes and goes by itself, so it
 * is below the page, where it moves no line of the text. On a phone the toolbar and the keyboard are there.
 */
export function SaveNotice({ info }: { info: SaveInfo }) {
  const text = info.error ?? info.warning;
  if (!text) return null;
  return <p className={`shrink-0 md:order-last px-4 py-2 text-sm text-pretty ${info.error ? "bg-danger-wash" : "bg-rail text-ink-soft"}`}>{text}</p>;
}

/** For a drawer, which covers the bar and silences everything behind it. It stays in view when the drawer scrolls. */
export function DrawerNotice({ info }: { info: SaveInfo }) {
  return (
    <div className="sticky top-0 z-10 [&>p]:mb-3">
      <div className={info.phase === "failed" ? "bg-danger-wash px-4 pt-1" : "sr-only"}>
        <SaveStatus info={info} className={IN_BAR} />
      </div>
      <SaveNotice info={info} />
    </div>
  );
}

interface Parts {
  /** null when there is no text to save, as in an act or a part */
  documentId: string | null;
  queue: TreeQueue;
  /** a title is being typed */
  typing: boolean;
  children(info: SaveInfo): ReactNode;
}

/**
 * Hands on the state of everything that is saved here: the open draft, titles, the order of chapters, and what else is
 * still on its way. Only what is inside redraws.
 */
export function Saving({ documentId, children, ...parts }: Parts) {
  const others = useOtherSaves(documentId);
  const all = (info: SaveInfo) => children(others.reduce(joinSaves, info));
  return documentId ? <WithText documentId={documentId} {...parts}>{all}</WithText> : <TitlesOnly {...parts}>{all}</TitlesOnly>;
}

const TYPING: SaveInfo = { ...IDLE, phase: "unsaved" };
const useTitles = (queue: TreeQueue, typing: boolean) => {
  const sent = useSyncExternalStore(queue.subscribe, queue.getSaveInfo, queue.getSaveInfo);
  return typing ? joinSaves(TYPING, sent) : sent;
};

function TitlesOnly({ queue, typing, children }: Omit<Parts, "documentId">) {
  return children(useTitles(queue, typing));
}

function WithText({ documentId, queue, typing, children }: Parts & { documentId: string }) {
  const { save } = useDocument(documentId);
  return children(joinSaves(save, useTitles(queue, typing)));
}

const format = new Intl.NumberFormat("en");
export const counted = (n: number, noun = "word") => `${format.format(n)} ${n === 1 ? noun : `${noun}s`}`;
