import type { GoalProgress, GoalState } from "@/lib/goals";
import { isRecurring, wordsPerDay } from "@/lib/goals";
import { outline } from "@/lib/outline";
import type { Goal, TreeNode } from "@/lib/types";

export const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;

/** A YYYY-MM-DD day in words. Noon keeps it on the same day in every time zone. */
export const dateLabel = (day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) =>
  new Date(`${day.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", options);

/** Names of the chapters and scenes a goal can be for, in the order of the book. */
export function chapterNames(nodes: TreeNode[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of outline(nodes)) {
    if (row.kind === "chapter") names.set(row.id, row.label);
    if (row.kind === "scene") names.set(row.id, `${names.get(row.parentId ?? "") ?? "Chapter"}, ${row.label}`);
  }
  return names;
}

const PERIOD_NAMES = { daily: "Daily goal", weekly: "Weekly goal", monthly: "Monthly goal" } as const;

export function goalName(goal: Goal, chapters: Map<string, string>): string {
  if (goal.title) return goal.title;
  switch (goal.kind) {
    case "chapter": return `Finish ${chapters.get(goal.nodeId ?? "") ?? "the chapter"}`;
    case "book": return "Finish the book";
    case "milestone": return "Milestone";
    default: return `${PERIOD_NAMES[goal.kind]} for ${goal.projectId ? "this book" : "every book"}`;
  }
}

/** null for a milestone that is finished by hand. */
export function progressText(goal: Goal, { done, target, remaining, unit }: GoalProgress): string | null {
  if (target === null) return null;
  if (goal.kind === "chapter" && unit === "chapters") return done ? "The chapter is marked as done." : "Reached when the chapter is marked as done.";
  if (unit === "chapters") return `${count(done)} of ${plural(target, "chapter")} done`;
  return `${count(done)} of ${plural(target, "word")}${remaining ? `, ${count(remaining)} left` : ""}`;
}

const REACHED = { daily: "Done for today", weekly: "Done for this week", monthly: "Done for this month" } as const;
export const reachedText = (goal: Goal) => (isRecurring(goal) ? REACHED[goal.kind as keyof typeof REACHED] : "Reached");

export function stateText(goal: Goal, state: GoalState, reached: boolean): string {
  if (state === "completed") return "Completed";
  if (state === "paused") return "Paused";
  const due = goal.dueOn && dateLabel(goal.dueOn);
  if (state === "overdue") return `Overdue, it was due ${due}`;
  return `${reached ? reachedText(goal) : "In progress"}${due ? `, due ${due}` : ""}`;
}

export function paceText(goal: Goal, state: GoalState, { remaining, unit }: GoalProgress, today: string): string | null {
  if (state !== "active" || !goal.dueOn || unit !== "words" || !remaining) return null;
  const pace = wordsPerDay(remaining, goal.dueOn, today);
  return pace === null ? null : `About ${plural(pace, "word")} a day to finish in time.`;
}
