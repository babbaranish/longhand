import type { Project } from "@/lib/types";

// The newest version of each book that a save of its details has brought back in this tab. Browser Back shows pages as
// they were loaded, so both the library and the details page ask here for anything newer.
const saved = new Map<string, Project>();
const listeners = new Set<() => void>();

export function detailsSaved(project: Project) {
  saved.set(project.id, newest(project));
  for (const listener of listeners) listener();
}

/** Runs after each save that lands, also one sent while its page was being left. */
export function onDetailsSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function newest(project: Project): Project {
  const known = saved.get(project.id);
  return known && known.updatedAt > project.updatedAt ? known : project;
}
