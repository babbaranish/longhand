import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { changes } from "@/lib/editor/changes";
import type { Sentence } from "@/lib/read-aloud/sentences";
import "@/lib/read-aloud/read-aloud.css";

export const readAloudKey = new PluginKey<DecorationSet>("readAloud");

/** Only the highlight moves: no step, no undo entry, no save, and the selection stays where it is. */
export const readAloudPlugin = new Plugin<DecorationSet>({
  key: readAloudKey,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, set) {
      const sentence = tr.getMeta(readAloudKey) as Sentence | null | undefined;
      if (sentence === undefined) return tr.docChanged ? set.map(changes(tr), tr.doc) : set;
      return sentence ? DecorationSet.create(tr.doc, [Decoration.inline(sentence.from, sentence.to, { class: "reading-aloud" })]) : DecorationSet.empty;
    },
  },
  props: { decorations: (state) => readAloudKey.getState(state) },
});

export function showSentence(editor: Editor, sentence: Sentence | null) {
  editor.view.dispatch(editor.state.tr.setMeta(readAloudKey, sentence));
}

/** Scrolls only when the sentence is off screen. The toolbar covers the top 6rem, hence the margin. */
export function revealSentence(view: EditorView, pos: number) {
  const { top, bottom } = view.coordsAtPos(pos);
  if (top >= 96 && bottom <= window.innerHeight) return;
  const node = view.domAtPos(pos).node;
  const element = node instanceof HTMLElement ? node : node.parentElement;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
}
