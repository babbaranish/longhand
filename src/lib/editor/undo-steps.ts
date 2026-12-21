import { Extension } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";

/** Steady typing starts a new undo step after this many ms: between two words, or later in the middle of a long one. */
const LONG = 3_000;
const LONGEST = 6_000;

const SENTENCE_END = /(?:[.!?…।]["'”’»)\]]*\s+|[。！？])$/u;
const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const before = ($pos: ResolvedPos) =>
  $pos.parent.isTextblock ? $pos.parent.textBetween(0, $pos.parentOffset, undefined, "\uFFFC") : "";

/** Whether what was typed after `text` is a part of its last character, such as an accent or a joined emoji. */
function isPartOfLast(text: string, next: string): boolean {
  if (next.length <= text.length || !next.startsWith(text)) return false;
  const from = Math.max(0, text.length - 40);
  const at = text.length - from;
  return characters.segment(next.slice(from)).containing(at)?.index !== at;
}

/**
 * Yjs joins everything typed without a pause of half a second into one undo step. This starts one at a new paragraph and
 * at a new sentence as well, and every few seconds, but never inside a character or a word that is still being composed.
 */
export const UndoSteps = Extension.create({
  name: "undoSteps",
  addProseMirrorPlugins() {
    let began = 0;
    let last = 0;
    let composition: unknown;
    return [
      new Plugin({
        // The place where Tiptap's own collaboration starts new steps: before Yjs hears of the change.
        filterTransaction(tr, state) {
          const undo = yUndoPluginKey.getState(state)?.undoManager;
          if (!undo || !tr.docChanged || tr.getMeta(ySyncPluginKey)) return true;
          const now = Date.now();
          const { $from } = state.selection;
          const text = before($from);
          const composing: unknown = tr.getMeta("composition");
          if ((composing && composing === composition) || isPartOfLast(text, before(tr.selection.$from))) {
            if (undo.lastChange > 0) undo.lastChange = now;
          } else if (
            now - began > (/\s$/.test(text) ? LONG : LONGEST)
            || SENTENCE_END.test(text)
            || tr.mapping.map($from.start(), -1) !== tr.selection.$from.start()
          ) {
            undo.stopCapturing();
          }
          composition = composing;
          if (undo.lastChange === 0 || now - last >= undo.captureTimeout) began = now;
          last = now;
          return true;
        },
      }),
    ];
  },
});
