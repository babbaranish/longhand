import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { ApiError, api } from "@/lib/api";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import type { Goal } from "@/lib/types";
import type { goalCreate, goalUpdate } from "@/lib/validation";
import { localDay } from "@/lib/words";

export type GoalPatch = z.input<typeof goalUpdate>;
export type NewGoal = z.input<typeof goalCreate>;

/** The goal as it will be once the server has stored the change. null when it is deleted. */
function changed(goal: Goal, { paused, completed, deleted, ...fields }: GoalPatch): Goal | null {
  if (deleted) return null;
  const now = new Date().toISOString();
  const next = { ...goal, ...fields };
  if (completed !== undefined) next.completedAt = completed ? now : null;
  if (paused !== undefined) next.pausedAt = paused ? now : null;
  if (next.completedAt) next.pausedAt = null;
  return next;
}

export function notSaved(error: unknown): string {
  if (error instanceof ApiError && error.code === "offline") {
    return "That change to your goals was not saved. Check the connection, then try again.";
  }
  return error instanceof Error ? error.message : "That change to your goals was not saved. Try again.";
}

/** The goals of one book and the ones for every book. Changes show at once, are sent in order, and go back if they fail. */
export function useGoals(projectId: string, reload: number, onTargetWords?: (targetWords: number | null) => void) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [save, setSave] = useState<SaveInfo>(IDLE);
  /** What the server has. null when deleted. */
  const stored = useRef(new Map<string, Goal | null>());
  /** The latest change of each goal. An older answer must not undo a newer change on the screen. */
  const latest = useRef(new Map<string, symbol>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    api<Goal[]>(`/api/goals?projectId=${projectId}`, { signal: controller.signal })
      .then((list) => {
        stored.current = new Map(list.map((goal) => [goal.id, goal]));
        setGoals(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err : new Error("Something went wrong. Try again."));
      });
    return () => controller.abort();
  }, [projectId, reload]);

  /** Every change, answer and rollback passes here. `next` is null when the goal is deleted. */
  function show(goal: Goal, next: Goal | null) {
    setGoals((list) => {
      const others = (list ?? []).filter((other) => other.id !== goal.id);
      return next ? [...others, next].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : others;
    });
    // Called from here and not from an effect, so a rollback is told even after the panel was closed.
    if (goal.kind === "book") onTargetWords?.(next?.targetWords ?? null);
  }

  /** Reports one change to the save status. Without `onRetry` the form that sent it shows the failure itself. */
  async function track<T>(work: Promise<T>, onRetry?: () => void): Promise<T> {
    waiting.current += 1;
    setSave((now) => ({ ...IDLE, phase: "saving", savedAt: now.savedAt }));
    try {
      const result = await work;
      waiting.current -= 1;
      if (!waiting.current) setSave({ ...IDLE, phase: "saved", savedAt: new Date().toISOString() });
      return result;
    } catch (err) {
      waiting.current -= 1;
      // The message itself is in a toast or in the form, so it is not said twice.
      setSave((now) => ({ ...IDLE, phase: onRetry ? "failed" : now.savedAt ? "saved" : "idle", savedAt: now.savedAt, onRetry }));
      throw err;
    }
  }

  /** Rejects when the change was not saved and has been undone. */
  function change(goal: Goal, patch: GoalPatch, onRetry?: () => void): Promise<unknown> {
    const id = goal.id;
    const mine = Symbol();
    latest.current.set(id, mine);
    show(goal, changed(goal, patch));
    const sent = queue.current.then(async () => {
      try {
        const next = await api<Goal>(`/api/goals/${id}?today=${localDay()}`, { method: "PATCH", body: patch });
        stored.current.set(id, patch.deleted ? null : next);
      } finally {
        if (latest.current.get(id) === mine) show(goal, stored.current.get(id) ?? null);
      }
    });
    queue.current = sent.catch(() => undefined);
    return track(sent, onRetry);
  }

  async function create(input: NewGoal) {
    const goal = await track(api<Goal>(`/api/goals?today=${localDay()}`, { body: input }));
    stored.current.set(goal.id, goal);
    show(goal, goal);
  }

  return { goals, error, save, track, change, create };
}
