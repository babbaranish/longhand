"use client";

import "./compare.css";
import { type Editor, Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { changes } from "@/lib/editor/changes";
import type { Change, Comparison } from "./diff";
import type { Range } from "./words";

export type SideName = "left" | "right";

interface Marks {
  /** Where each compared block starts now. They move with the text until the next comparison. */
  starts: number[];
  drawn: DecorationSet;
}

const key = new PluginKey<Marks>("compare");
const NONE: Marks = { starts: [], drawn: DecorationSet.empty };

/** Draws what differs over the text. Nothing here changes the text itself. */
export const CompareMarks = Extension.create({
  name: "compareMarks",
  addProseMirrorPlugins() {
    return [
      new Plugin<Marks>({
        key,
        state: {
          init: () => NONE,
          apply(tr: Transaction, marks) {
            const next: Marks | undefined = tr.getMeta(key);
            if (next) return next;
            if (!tr.docChanged || marks === NONE) return marks;
            const map = changes(tr);
            return { starts: marks.starts.map((start) => map.map(start)), drawn: marks.drawn.map(map, tr.doc) };
          },
        },
        props: { decorations: (state) => key.getState(state)?.drawn },
      }),
    ];
  },
});

// Spans with a role, and never <del>, <ins> or <u>: the editor would read those back as the writer's own formatting.
const ONLY = {
  left: { block: "compare-block compare-removed", words: { class: "compare-words compare-removed", role: "deletion" } },
  right: { block: "compare-block compare-added", words: { class: "compare-words compare-added", role: "insertion" } },
};

export function drawComparison(doc: Node, side: SideName, comparison: Comparison, current: Change | null = null): DecorationSet {
  const decorations: Decoration[] = [];
  for (const row of comparison.rows) {
    const index = row[side];
    if (index === null) continue;
    const paired = row.left !== null && row.right !== null;
    if (paired && !row.words) continue;
    const { node, pos } = comparison[side][index];
    const here = current?.[side] === index ? " compare-current" : "";
    decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: (paired ? "compare-block compare-changed" : ONLY[side].block) + here }));
    const words: Range[] = row.words ? row.words[side] : [{ from: 0, to: node.content.size }];
    for (const { from, to } of words) if (from < to) decorations.push(Decoration.inline(pos + 1 + from, pos + 1 + to, ONLY[side].words));
  }
  return DecorationSet.create(doc, decorations);
}

/**
 * Shows a comparison in one of its two editors, or only remembers where its paragraphs are. False when the text has
 * changed since: the next comparison is on its way then, and the marks there are stay for as long.
 */
export function showComparison(editor: Editor, side: SideName, comparison: Comparison, { draw, current }: { draw: boolean; current: Change | null }): boolean {
  const { state, view } = editor;
  if (editor.isDestroyed || state.doc !== comparison.docs[side === "left" ? 0 : 1]) return false;
  const marks: Marks = {
    starts: comparison[side].map(({ pos }) => pos),
    drawn: draw ? drawComparison(state.doc, side, comparison, current) : DecorationSet.empty,
  };
  view.dispatch(state.tr.setMeta(key, marks));
  return true;
}

/** Where a compared block starts in the text as it is now. */
export const startOf = (editor: Editor, index: number): number | null => key.getState(editor.state)?.starts[index] ?? null;

/** Takes the marks away at once, also while the text is still being compared. */
export function hideMarks(editor: Editor) {
  const marks = key.getState(editor.state);
  if (marks && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, { ...marks, drawn: DecorationSet.empty }));
}
