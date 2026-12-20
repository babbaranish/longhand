import type { Cloth, Project, ProjectStatus, ProjectType, WritingStats } from "@/lib/types";

export const TYPE_LABELS: Record<ProjectType, string> = {
  novel: "Novel", novella: "Novella", short_story: "Short story", poetry: "Poetry",
  screenplay: "Screenplay", essay: "Essay",
};

export const CLOTH_LABELS: Record<Cloth, string> = {
  bottle: "Bottle green", oxblood: "Oxblood", navy: "Navy", ochre: "Ochre", plum: "Plum", slate: "Slate",
};

/** The groups of the library, in order. "all" is every book that is neither archived nor deleted. */
export const GROUP_LABELS = {
  all: "All", planning: "Planning", drafting: "Drafting", editing: "Editing", completed: "Completed",
  archived: "Archived", deleted: "Deleted",
};
export type BookGroup = keyof typeof GROUP_LABELS;

const STATUS_GROUPS: Record<ProjectStatus, BookGroup> = {
  idea: "planning", outlining: "planning", drafting: "drafting", editing: "editing", completed: "completed",
};
/** What a writer can choose. "idea" is stored on new books, and reads as Planning too. */
export const STATUS_CHOICES: ProjectStatus[] = ["outlining", "drafting", "editing", "completed"];
export const choiceOf = (status: ProjectStatus): ProjectStatus => (status === "idea" ? "outlining" : status);
export const statusLabel = (status: ProjectStatus) => GROUP_LABELS[STATUS_GROUPS[status]];

export function groupOf({ status, archivedAt, deletedAt }: Pick<Project, "status" | "archivedAt" | "deletedAt">): BookGroup {
  if (deletedAt) return "deleted";
  return archivedAt ? "archived" : STATUS_GROUPS[status];
}

export const SUGGESTED_TARGETS: Record<ProjectType, number> = {
  novel: 80_000, novella: 30_000, short_story: 5_000, poetry: 10_000, screenplay: 20_000, essay: 3_000,
};

export const number = (n: number) => n.toLocaleString("en-US");
export const counted = (n: number, thing: string) => `${number(n)} ${thing}${n === 1 ? "" : "s"}`;
const words = (n: number) => counted(n, "word");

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

export function lastEdited(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Edited just now";
  if (minutes < 60) return `Edited ${counted(minutes, "minute")} ago`;
  if (minutes < 24 * 60) return `Edited ${counted(Math.floor(minutes / 60), "hour")} ago`;
  if (minutes < 7 * 24 * 60) return `Edited ${counted(Math.floor(minutes / (24 * 60)), "day")} ago`;
  return `Edited ${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
}

/** null means no target. undefined means it is not a number the server accepts. */
export function parseTarget(text: string): number | null | undefined {
  const digits = text.replace(/[\s,]/g, "");
  if (digits === "") return null;
  const value = /^\d+$/.test(digits) ? Number(digits) : 0;
  return value >= 1 && value <= 5_000_000 ? value : undefined;
}
