// Which items are collapsed, remembered in this browser for each book.
const key = (projectId: string) => `longhand:outline-collapsed:${projectId}`;

export function readCollapsed(projectId: string): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key(projectId)) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeCollapsed(projectId: string, ids: ReadonlySet<string>) {
  try {
    localStorage.setItem(key(projectId), JSON.stringify([...ids]));
  } catch {
    // Storage is full or switched off. The next visit shows everything, which is no loss.
  }
}
