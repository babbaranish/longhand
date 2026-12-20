export type Anchor = { top: number; bottom: number; left: number };
export type Size = { width: number; height: number };

const GAP = 4;
const MARGIN = 8;

// Below the trigger, flipped above when it would leave the viewport, and kept horizontally on screen.
export function placeMenu(anchor: Anchor, menu: Size, viewport: Size): { top: number; left: number } {
  const below = anchor.bottom + GAP;
  const top =
    below + menu.height <= viewport.height - MARGIN ? below : Math.max(MARGIN, anchor.top - GAP - menu.height);
  const left = Math.min(Math.max(anchor.left, MARGIN), Math.max(MARGIN, viewport.width - menu.width - MARGIN));
  return { top, left };
}
