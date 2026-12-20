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

/** Tells the toasts that were shown before and no longer are, whether answered, dismissed or dropped. */
export function closeGone<T extends { onClose?: () => void }>(before: T[], now: T[]): void {
  for (const item of before) if (!now.includes(item)) item.onClose?.();
}
