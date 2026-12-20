import type { Project, ProjectStatus } from "@/lib/types";
import { GROUP_LABELS, groupOf, type BookGroup } from "./format";

const byTitle = new Intl.Collator("en", { numeric: true });
const openedAt = (project: Project) => project.lastOpenedAt ?? project.createdAt;
/** A book without a target has no progress, so it comes after those that have one. */
const progress = ({ wordCount, targetWords }: Project) => (targetWords ? wordCount / targetWords : -1);

export const SORTS = {
  opened: { label: "Last opened", compare: (a: Project, b: Project) => openedAt(b).localeCompare(openedAt(a)) },
  edited: { label: "Last edited", compare: (a: Project, b: Project) => b.updatedAt.localeCompare(a.updatedAt) },
  title: { label: "Title", compare: (a: Project, b: Project) => byTitle.compare(a.title, b.title) },
  words: { label: "Most words", compare: (a: Project, b: Project) => b.wordCount - a.wordCount },
  progress: { label: "Most progress", compare: (a: Project, b: Project) => progress(b) - progress(a) },
  created: { label: "Newest", compare: (a: Project, b: Project) => b.createdAt.localeCompare(a.createdAt) },
};
export type Sort = keyof typeof SORTS;

/** What the library shows. It is kept in the address, so reload and Back keep it. */
export interface LibraryQuery {
  view: BookGroup;
  q: string;
  genre: string;
  sort: Sort;
}

export function readQuery(params: Pick<URLSearchParams, "get">): LibraryQuery {
  const view = params.get("view") ?? "";
  const sort = params.get("sort") ?? "";
  return {
    view: Object.hasOwn(GROUP_LABELS, view) ? (view as BookGroup) : "all",
    q: (params.get("q") ?? "").slice(0, 200),
    genre: (params.get("genre") ?? "").slice(0, 100),
    sort: Object.hasOwn(SORTS, sort) ? (sort as Sort) : "opened",
  };
}

/** The address for a query. Other parameters, such as the book pulled out of the shelf, are left alone. */
export function libraryUrl(query: LibraryQuery, search = ""): string {
  const params = new URLSearchParams(search);
  const usual = { view: "all", q: "", genre: "", sort: "opened" };
  for (const key of ["view", "q", "genre", "sort"] as const) {
    if (query[key] === usual[key]) params.delete(key);
    else params.set(key, query[key]);
  }
  return params.size ? `/?${params}` : "/";
}

export function inGroup(project: Project, group: BookGroup): boolean {
  const own = groupOf(project);
  return group === "all" ? own !== "archived" && own !== "deleted" : own === group;
}

const genreKey = (genre: string) => genre.trim().toLowerCase();

/** Each genre in use, once, however its capitals are written. */
export function genresOf(projects: Project[]): string[] {
  const genres = new Map<string, string>();
  for (const { genre } of projects) if (genreKey(genre) && !genres.has(genreKey(genre))) genres.set(genreKey(genre), genre.trim());
  return [...genres.values()].sort(byTitle.compare);
}

export function findBooks(projects: Project[], { view, q, genre, sort }: LibraryQuery): Project[] {
  const needle = q.trim().toLowerCase();
  return projects
    .filter((p) => inGroup(p, view) && (!genre || genreKey(p.genre) === genreKey(genre)))
    .filter(
      (p) =>
        !needle ||
        [p.title, p.subtitle, p.genre, p.description, p.synopsis].some((text) => text.toLowerCase().includes(needle)),
    )
    .sort(SORTS[sort].compare);
}

export type BookChange = { archived: boolean } | { deleted: boolean } | { status: ProjectStatus };

export function undoOf(project: Project, change: BookChange): BookChange {
  if ("status" in change) return { status: project.status };
  return "archived" in change ? { archived: !change.archived } : { deleted: !change.deleted };
}
