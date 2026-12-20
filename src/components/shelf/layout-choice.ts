export type Layout = "covers" | "shelf";

const KEY = "longhand:library-layout";
const listeners = new Set<() => void>();
let chosen: Layout | null = null;

function stored(): Layout {
  try {
    return localStorage.getItem(KEY) === "shelf" ? "shelf" : "covers";
  } catch {
    return "covers";
  }
}

export const readLayout = (): Layout => (chosen ??= stored());

export function saveLayout(layout: Layout) {
  chosen = layout;
  try {
    localStorage.setItem(KEY, layout);
  } catch {
    // Storage can be full or turned off. The choice then lasts until the page is closed.
  }
  for (const listener of listeners) listener();
}

export function watchLayout(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
