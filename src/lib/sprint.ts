import { useCallback, useSyncExternalStore } from "react";

export type Sprint = {
  projectId: string;
  startedAt: number;
  endsAt: number;
  startWords: number;
  words: number;
  done: boolean;
};

const KEY = "longhand.sprint";
const MINUTE_MS = 60_000;
const MIN_MINUTES = 1;
const MAX_MINUTES = 180;
const TICK_MS = 1_000;

/** Minutes kept between 1 and 180. Anything that is not a number counts as 1. */
export function clampMinutes(minutes: number): number {
  return Number.isFinite(minutes) ? Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes))) : MIN_MINUTES;
}

const wordCount = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/** A sprint that starts at `now` with the project at `projectWords`. */
export function startSprint(projectId: string, minutes: number, projectWords: number, now: number): Sprint {
  return {
    projectId,
    startedAt: now,
    endsAt: now + clampMinutes(minutes) * MINUTE_MS,
    startWords: wordCount(projectWords),
    words: 0,
    done: false,
  };
}

/** Marks a sprint done once its time is up, even when no tab was open to see it end. */
export function settle(s: Sprint, now: number): Sprint {
  return s.done || now < s.endsAt ? s : { ...s, done: true };
}

/** Ends a running sprint now. The words counted so far stay. */
export const endSprint = (s: Sprint, now: number): Sprint =>
  s.done ? s : { ...s, endsAt: Math.min(s.endsAt, Math.max(now, s.startedAt)), done: true };

/**
 * Counts the project's words against a sprint. `seen` is the last reading this tab made for this sprint.
 *
 * A tab writes only when its own reading changes. A tab that is behind the document (still loading, or a
 * background tab with old text) keeps its old reading and stays quiet, so it cannot pull the count down and
 * back up. Its first reading only sets the baseline. After endsAt nothing counts: the sprint keeps the last
 * count from before the end.
 */
export function countSprint(s: Sprint, projectWords: number, now: number, seen: number | undefined): Sprint {
  if (s.done || now >= s.endsAt) return settle(s, now);
  const reading = wordCount(projectWords);
  if (seen === undefined || seen === reading) return s;
  const words = Math.max(0, reading - s.startWords);
  return words === s.words ? s : { ...s, words };
}

const isWholeCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const isTime = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;

/** Reads a saved sprint. Broken JSON, a wrong shape or an older version is treated as no sprint. */
export function parseSprint(raw: string | null): Sprint | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const { projectId, startedAt, endsAt, startWords, words, done } = v as Record<string, unknown>;
  if (typeof projectId !== "string" || !projectId || projectId.length > 200) return null;
  if (!isTime(startedAt) || !isTime(endsAt) || !isWholeCount(startWords) || !isWholeCount(words)) return null;
  if (typeof done !== "boolean") return null;
  const span = endsAt - startedAt;
  // One that was ended early can be shorter than the shortest sprint.
  if (span < (done ? 0 : MIN_MINUTES * MINUTE_MS) || span > MAX_MINUTES * MINUTE_MS) return null;
  return { projectId, startedAt, endsAt, startWords, words, done };
}

// Browser state: one sprint for every tab, shared through localStorage and the storage event.
type Snap = { sprint: Sprint | null; now: number };

let snap: Snap | null = null; // null until the first read in the browser
let seen: { startedAt: number; words: number } | null = null; // this tab's last reading, per sprint
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function readSaved(): Sprint | null {
  try {
    return parseSprint(typeof window === "undefined" ? null : window.localStorage.getItem(KEY));
  } catch {
    return null; // storage can be blocked or broken; the sprint then lives only in this tab
  }
}

function writeSaved(s: Sprint | null) {
  try {
    if (typeof window === "undefined") return;
    if (s) window.localStorage.setItem(KEY, JSON.stringify(s));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Full or blocked: the sprint still works in this tab, it just will not survive a reload.
  }
}

function getSnapshot(): Snap {
  if (!snap) snap = { sprint: readSaved(), now: Date.now() };
  const now = Date.now();
  if (snap.sprint && settle(snap.sprint, now) !== snap.sprint) snap = { sprint: settle(snap.sprint, now), now };
  return snap;
}

function emit() {
  listeners.forEach((listener) => listener());
  syncTimer();
}

/** One interval for all subscribers, and only while a sprint runs. */
function syncTimer() {
  const running = listeners.size > 0 && !!snap?.sprint && !snap.sprint.done;
  if (running && timer === undefined) timer = setInterval(tick, TICK_MS);
  if (!running && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

function tick() {
  snap = { sprint: getSnapshot().sprint, now: Date.now() };
  emit();
}

function commit(sprint: Sprint | null) {
  snap = { sprint, now: Date.now() };
  writeSaved(sprint);
  emit();
}

function onStorage(e: StorageEvent) {
  if (e.key !== KEY && e.key !== null) return;
  // Another tab changed the sprint: adopt it and do not write it back.
  snap = { sprint: parseSprint(e.newValue), now: Date.now() };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  syncTimer();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
    syncTimer();
  };
}

const getServerSnapshot = () => null;

/**
 * The sprint of this book, and actions on it. A sprint of another book reads as null here.
 * Only one sprint runs in the browser: start() replaces any sprint, including one still running in another book.
 * `remaining` is in ms and ticks each second while a sprint runs.
 */
export function useSprint(projectId: string) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const sprint = state?.sprint?.projectId === projectId ? state.sprint : null;
  const remaining = sprint && !sprint.done ? Math.max(0, sprint.endsAt - (state?.now ?? 0)) : 0;

  const start = useCallback(
    (minutes: number, projectWords: number) => {
      const s = startSprint(projectId, minutes, projectWords, Date.now());
      seen = { startedAt: s.startedAt, words: wordCount(projectWords) };
      commit(s);
    },
    [projectId],
  );

  /** Call with the project's current word count. Only changes are written. */
  const count = useCallback(
    (projectWords: number) => {
      const s = getSnapshot().sprint;
      if (!s || s.projectId !== projectId) return;
      const reading = wordCount(projectWords);
      const prev = seen?.startedAt === s.startedAt ? seen.words : undefined;
      seen = { startedAt: s.startedAt, words: reading };
      const next = countSprint(s, reading, Date.now(), prev);
      if (next !== s) commit(next);
    },
    [projectId],
  );

  const end = useCallback(() => {
    const s = getSnapshot().sprint;
    if (s?.projectId === projectId && !s.done) commit(endSprint(s, Date.now()));
  }, [projectId]);

  /** Dismisses this book's sprint, for example after the result is shown. */
  const clear = useCallback(() => {
    if (getSnapshot().sprint?.projectId === projectId) commit(null);
  }, [projectId]);

  return { sprint, start, count, end, clear, remaining };
}
