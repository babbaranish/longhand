import type { ProjectStatus, ProjectType, WritingStats } from "@/lib/types";

export const TYPE_LABELS: Record<ProjectType, string> = {
  novel: "Novel", novella: "Novella", short_story: "Short story", poetry: "Poetry",
  screenplay: "Screenplay", essay: "Essay",
};

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  idea: "Idea", outlining: "Outlining", drafting: "Drafting", editing: "Editing", completed: "Completed",
};

export const SUGGESTED_TARGETS: Record<ProjectType, number> = {
  novel: 80_000, novella: 30_000, short_story: 5_000, poetry: 10_000, screenplay: 20_000, essay: 3_000,
};

export const number = (n: number) => n.toLocaleString("en-US");
const words = (n: number) => `${number(n)} ${n === 1 ? "word" : "words"}`;

export function progressSentence(stats: WritingStats, goal: number): string {
  const left = goal - stats.today;
  let sentence = stats.today > 0 ? `${words(stats.today)} today` : "No words yet today";
  if (goal > 0) {
    if (left > 0) sentence += `, ${number(left)} to go`;
    else sentence += left === 0 ? ", which meets your goal" : `, past your goal of ${number(goal)}`;
  }
  sentence += ".";
  if (stats.streak > 1) sentence += ` ${number(stats.streak)} days in a row${stats.today > 0 ? "" : " so far"}.`;
  return sentence;
}

export function progressOfTarget(written: number, target: number | null): string {
  return target === null ? words(written) : `${number(written)} of ${words(target)}`;
}

export function lastOpened(iso: string | null, now = new Date()): string {
  if (!iso) return "Not opened yet";
  const date = new Date(iso);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days <= 0) return "Opened today";
  if (days === 1) return "Opened yesterday";
  if (days < 7) return `Opened ${days} days ago`;
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return `Opened ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year })}`;
}

/** null means no target. undefined means it is not a number the server accepts. */
export function parseTarget(text: string): number | null | undefined {
  const digits = text.replace(/[\s,]/g, "");
  if (digits === "") return null;
  const value = /^\d+$/.test(digits) ? Number(digits) : 0;
  return value >= 1 && value <= 5_000_000 ? value : undefined;
}
