"use client";

import { useEffect, useRef } from "react";
import { useToast } from "@/components/ui";
import { useSprint, type Sprint } from "@/lib/sprint";
import { plural } from "./goal-text";

const MINUTE = 60_000;

/** The time as a clock: "24:59", or "0:45" in the last minute. */
export function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Whole minutes, then seconds in the last minute: "12 min", "45 s". */
function shortLeft(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min` : `${seconds} s`;
}

/** The same for a screen reader, spoken once per minute: "12 minutes left", "45 seconds left". */
function longLeft(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return seconds >= 60 ? `${plural(Math.floor(seconds / 60), "minute")} left` : `${plural(seconds, "second")} left`;
}

/** The words of a sprint now: frozen once it is done. */
export const wordsOf = (sprint: Sprint, projectWords: number) =>
  sprint.done ? sprint.words : Math.max(0, projectWords - sprint.startWords);

/** The minutes a sprint lasted, at least one. */
export const minutesOf = (sprint: Sprint) => Math.max(1, Math.round((sprint.endsAt - sprint.startedAt) / MINUTE));

export const resultText = (sprint: Sprint) => `${plural(sprint.words, "word")} in ${plural(minutesOf(sprint), "minute")}`;

/**
 * The writing sprint of this book, while it runs: a small button with the time left, which opens the Goals panel. It
 * feeds the word count, and says the result once when a running sprint ends, without taking focus from the page.
 */
export function SprintStatus({ projectId, projectWords, onOpen }: {
  projectId: string;
  /** the book's live word count, as the top bar shows it */
  projectWords: number;
  onOpen(): void;
}) {
  const { sprint, count, remaining } = useSprint(projectId);
  const toast = useToast();
  // Only a sprint seen running in this page is announced when it ends. One that ended before the reload is not.
  const seen = useRef(false);

  useEffect(() => {
    count(projectWords);
  }, [projectWords, count]);

  useEffect(() => {
    if (!sprint) {
      seen.current = false;
      return;
    }
    if (!sprint.done) {
      seen.current = true;
      return;
    }
    if (!seen.current) return;
    seen.current = false;
    // The toast is a live region, so screen readers hear it too.
    toast(`Writing sprint done: ${resultText(sprint)}`);
  }, [sprint, toast]);

  if (!sprint || sprint.done) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Writing sprint, ${longLeft(remaining)}`}
      className="inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs font-medium whitespace-nowrap text-ink tabular-nums hover:bg-ink/8 touch:min-h-11"
    >
      <span aria-hidden className="size-1.5 rounded-full bg-green forced-colors:bg-[CanvasText]" />
      <span aria-hidden>{shortLeft(remaining)}</span>
    </button>
  );
}
