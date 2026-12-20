/**
 * Where focus goes when `row` is removed: the first enabled button of the next row, else of the previous row,
 * else the section heading. Call it before the removal, then focus the result after.
 */
export function focusTargetAfter(row: HTMLElement | null): HTMLElement | null {
  const sibling = row?.nextElementSibling ?? row?.previousElementSibling;
  const button = sibling?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? null;
  return button ?? row?.closest("section")?.querySelector<HTMLElement>("h2") ?? null;
}
