export const MAX_VISIBLE = 3;

// Drops the oldest toast without an action first, so an Undo is only dropped when every toast has one.
export function trimToasts<T extends { action?: unknown }>(list: T[]): T[] {
  const next = [...list];
  while (next.length > MAX_VISIBLE) {
    const plain = next.findIndex((item) => !item.action);
    next.splice(plain === -1 ? 0 : plain, 1);
  }
  return next;
}
