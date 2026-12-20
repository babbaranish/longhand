import { daysBetween } from "./streak";
import type { Goal, Preferences, TreeNode } from "./types";

export type GoalState = "active" | "paused" | "completed" | "overdue";

/** These start again by themselves, so they never end and have no due date. */
export const isRecurring = ({ kind }: Pick<Goal, "kind">) => kind === "daily" || kind === "weekly" || kind === "monthly";

/** A goal that is reached but not marked as completed stays active: it is not overdue, and the writer ends it. */
export function goalState(
  goal: Pick<Goal, "kind" | "dueOn" | "pausedAt" | "completedAt">,
  today: string,
  reached = false,
): GoalState {
  if (goal.completedAt) return "completed";
  if (goal.pausedAt) return "paused";
  return goal.dueOn && goal.dueOn < today && !reached && !isRecurring(goal) ? "overdue" : "active";
}

export const PAST_DUE = "Choose today or a later day.";
/** Whether a new due date is already over. A day the goal has had before is left alone. */
export const isPast = (dueOn: string | null | undefined, had: string | null, today: string) => !!dueOn && dueOn !== had && dueOn < today;

/** Words written today, this week and this month. */
export interface Written {
  today: number;
  week: number;
  month: number;
}

export interface GoalContext {
  /** in the goal's own book */
  book: Written;
  /** in every book together */
  all: Written;
  /** words in the whole book */
  words: number;
  /** the book's live nodes */
  nodes: Pick<TreeNode, "id" | "parentId" | "kind" | "status" | "wordCount">[];
}

export interface GoalProgress {
  done: number;
  /** null for a milestone that is finished by hand */
  target: number | null;
  remaining: number;
  unit: "words" | "chapters";
  /** For a recurring goal this means done for today, this week or this month. */
  reached: boolean;
  /** book goals only */
  chapters?: { done: number; total: number };
}

const PERIOD = { daily: "today", weekly: "week", monthly: "month" } as const;

export function goalProgress(goal: Pick<Goal, "kind" | "projectId" | "nodeId" | "targetWords">, context: GoalContext): GoalProgress {
  const toward = (done: number, target: number | null, unit: GoalProgress["unit"] = "words"): GoalProgress => ({
    done,
    target,
    unit,
    remaining: target === null ? 0 : Math.max(0, target - done),
    // A book without chapters has nothing to finish yet.
    reached: !!target && done >= target,
  });

  switch (goal.kind) {
    case "daily":
    case "weekly":
    case "monthly":
      return toward((goal.projectId ? context.book : context.all)[PERIOD[goal.kind]], goal.targetWords);
    case "chapter": {
      if (goal.targetWords === null) {
        return toward(context.nodes.some((n) => n.id === goal.nodeId && n.status === "done") ? 1 : 0, 1, "chapters");
      }
      // A chapter's scenes are part of it.
      const inside = context.nodes.filter((n) => n.id === goal.nodeId || n.parentId === goal.nodeId);
      return toward(inside.reduce((sum, n) => sum + n.wordCount, 0), goal.targetWords);
    }
    case "book": {
      const all = context.nodes.filter((n) => n.kind === "chapter");
      const chapters = { done: all.filter((n) => n.status === "done").length, total: all.length };
      return goal.targetWords === null
        ? { ...toward(chapters.done, chapters.total, "chapters"), chapters }
        : { ...toward(context.words, goal.targetWords), chapters };
    }
    case "milestone":
      return goal.targetWords === null ? toward(0, null) : toward(context.words, goal.targetWords);
  }
}

/** Words to write each day, today included, to finish by the due date. null once that day has passed. */
export function wordsPerDay(remaining: number, dueOn: string, today: string): number | null {
  const days = daysBetween(today, dueOn) + 1;
  return days < 1 ? null : Math.ceil(remaining / days);
}

export const EVERY_BOOK_DAILY = "every-book-daily";

/** The daily goal for every book lives in preferences. This is the same goal in the shape of the others, or null when off. */
export function everyBookDaily({ dailyGoal, dailyGoalPaused }: Pick<Preferences, "dailyGoal" | "dailyGoalPaused">): Goal | null {
  if (!dailyGoal) return null;
  const never = new Date(0).toISOString();
  return {
    id: EVERY_BOOK_DAILY, projectId: null, nodeId: null, kind: "daily", title: "", targetWords: dailyGoal, dueOn: null,
    pausedAt: dailyGoalPaused ? never : null, completedAt: null, createdAt: never, updatedAt: never,
  };
}
