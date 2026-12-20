import { placeMenu, type Size } from "@/components/ui/position";

interface Edges {
  top: number;
  bottom: number;
}

/** Beside a word, like a menu beside its button. Null when the word is not in sight, under the toolbar for example. */
export function placeCard(word: Edges & { left: number }, card: Size, toolbar: Edges | null, page: Edges & { width: number }) {
  const barBelow = !!toolbar && toolbar.top > page.bottom / 2;
  const top = toolbar && !barBelow ? Math.max(page.top, toolbar.bottom) : page.top;
  const bottom = barBelow ? Math.min(page.bottom, toolbar.top) : page.bottom;
  if (word.bottom <= top || word.top >= bottom) return null;
  return placeMenu(word, card, { width: page.width, height: bottom });
}
