import { appendText, hiddenText, mergeUpdates, removesText } from "./yjs";

/** `reusable` marks a recent version made here, which takes further late words instead of a new version each time. */
export type LateVersion = { id: string; state: Uint8Array; reusable: boolean };

/**
 * A device that was offline can send words for a paragraph that a restore, or another window, has since removed. They
 * merge, but nobody can see them. This returns the version that keeps them findable: the first of `versions` that still
 * has their paragraph, with the words in place, or else the chapter with the words added at the end.
 * A null `id` asks for a new version; otherwise that version is to be updated.
 */
export function placeLateWords(args: {
  words: string[];
  after: Uint8Array;
  update: Uint8Array;
  versions: LateVersion[];
}): { id: string | null; state: Uint8Array } {
  const home = args.versions.find((version) => {
    const there = hiddenText(version.state, args.update);
    return there.text.length === 0 && !there.waiting;
  });
  if (home) {
    // The update also carries every removal its device knows of. One of those may take away words kept here earlier.
    const reuse = home.reusable && !removesText(home.state, args.update);
    return { id: reuse ? home.id : null, state: mergeUpdates(home.state, args.update) };
  }
  const open = args.versions.find((version) => version.reusable);
  return { id: open?.id ?? null, state: appendText(open?.state ?? args.after, args.words) };
}
