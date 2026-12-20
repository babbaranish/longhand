import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findMatches } from "@/lib/find";
import type { SearchOptions } from "@/lib/types";
import { replaceCommented } from "./comment";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    searchHighlight: {
      /** Highlights every match. Null clears them. The caret stays where it is. */
      setSearch: (options: SearchOptions | null) => ReturnType;
      nextMatch: () => ReturnType;
      previousMatch: () => ReturnType;
      /** Replaces the current match and moves to the next one. */
      replaceCurrent: (text: string) => ReturnType;
    };
  }
  interface Storage {
    /** index counts from 0, and is -1 when nothing matches */
    searchHighlight: { count: number; index: number };
  }
}

interface Match {
  from: number;
  to: number;
}

interface Search {
  options: SearchOptions;
  matches: Match[];
  index: number;
  /** Offsets inside each paragraph. Unchanged paragraphs are the same object after an edit, so typing rescans one. */
  found: WeakMap<Node, Match[]>;
  decorations: DecorationSet;
}

const key = new PluginKey<Search | null>("searchHighlight");
type Meta = { options: SearchOptions | null } | { index: number } | { replacedTo: number };

function collect(doc: Node, options: SearchOptions, found: WeakMap<Node, Match[]>): Match[] {
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let offsets = found.get(node);
    if (!offsets) {
      const text = node.textBetween(0, node.content.size, undefined, "\uFFFC");
      offsets = findMatches(text, options).map(({ start, end }) => ({ from: start, to: end }));
      found.set(node, offsets);
    }
    for (const { from, to } of offsets) matches.push({ from: pos + 1 + from, to: pos + 1 + to });
    return false;
  });
  return matches;
}

/** The first match at or after `pos`, or the first of all. -1 when there are none. */
function indexFrom(matches: Match[], pos: number): number {
  return matches.length === 0 ? -1 : Math.max(0, matches.findIndex((match) => match.from >= pos));
}

function build(doc: Node, options: SearchOptions, matches: Match[], index: number, found: Search["found"]): Search {
  const decorations = DecorationSet.create(
    doc,
    matches.map(({ from, to }, i) =>
      Decoration.inline(from, to, { class: i === index ? "bg-mark-active search-active" : "bg-mark" }),
    ),
  );
  return { options, matches, index, found, decorations };
}

export const SearchHighlight = Extension.create({
  name: "searchHighlight",

  addStorage() {
    return { count: 0, index: -1 };
  },

  // Extensions hear this before any panel does, so the counts a panel reads here are fresh.
  onTransaction() {
    const search = key.getState(this.editor.state);
    this.storage.count = search?.matches.length ?? 0;
    this.storage.index = search?.index ?? -1;
  },

  addCommands() {
    const step =
      (by: number) =>
      () =>
      ({ state, tr, dispatch }: { state: EditorState; tr: EditorState["tr"]; dispatch?: unknown }) => {
        const search = key.getState(state);
        if (!search?.matches.length) return false;
        const index = (search.index + by + search.matches.length) % search.matches.length;
        if (dispatch) {
          tr.setMeta(key, { index } satisfies Meta);
          // The caret waits at the match. It is not selected, so typing cannot overwrite it.
          tr.setSelection(TextSelection.create(tr.doc, search.matches[index].to));
        }
        return true;
      };
    return {
      setSearch:
        (options) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(key, { options } satisfies Meta);
          return true;
        },
      nextMatch: step(1),
      previousMatch: step(-1),
      replaceCurrent:
        (text) =>
        ({ state, tr, dispatch }) => {
          const search = key.getState(state);
          const match = search?.matches[search.index];
          if (!match) return false;
          if (dispatch) {
            const { from, to } = match;
            replaceCommented(tr, from, to, () => (text ? tr.insertText(text, from, to) : tr.delete(from, to)));
            tr.setMeta(key, { replacedTo: match.from + text.length } satisfies Meta);
            // Each replacement is its own undo step.
            tr.setMeta("inputRule", true);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<Search | null>({
        key,
        state: {
          init: () => null,
          apply(tr, search, _before, state) {
            const meta = tr.getMeta(key) as Meta | undefined;
            if (meta && "options" in meta) {
              const { options } = meta;
              if (!options?.query) return null;
              const found: Search["found"] = new WeakMap();
              const matches = collect(tr.doc, options, found);
              return build(tr.doc, options, matches, indexFrom(matches, state.selection.from), found);
            }
            if (!search) return null;
            if (tr.docChanged) {
              const matches = collect(tr.doc, search.options, search.found);
              const active = search.matches[search.index];
              const from = meta && "replacedTo" in meta ? meta.replacedTo : active ? tr.mapping.map(active.from) : 0;
              return build(tr.doc, search.options, matches, indexFrom(matches, from), search.found);
            }
            return meta && "index" in meta ? build(tr.doc, search.options, search.matches, meta.index, search.found) : search;
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
        },
        view: () => ({
          update(view, before) {
            const now = key.getState(view.state);
            const was = key.getState(before);
            if (!now || (was?.options === now.options && was.index === now.index)) return;
            view.dom.querySelector(".search-active")?.scrollIntoView({ block: "nearest" });
          },
        }),
      }),
    ];
  },
});
