import { Extension, mergeAttributes, Node, type Extensions } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { TextAlign } from "@tiptap/extension-text-align";
import { type EditorState, NodeSelection, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import type * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";
import { fillBlank } from "./blank";
import { CommentMark } from "./comment";
import { Link } from "./link";
import { cleanPastedHtml } from "./paste";
import { Typography } from "./typography";
import { UndoSteps } from "./undo-steps";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    sceneBreak: {
      /** Puts a scene break at the caret. Selected text is kept. */
      insertSceneBreak: () => ReturnType;
    };
  }
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Where an image lives. Null unless the id is a UUID, so a manuscript cannot point at another server. */
export const assetUrl = (assetId: unknown): string | null =>
  typeof assetId === "string" && UUID.test(assetId) ? `/api/assets/${assetId}` : null;

const Image = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      assetId: { default: null, rendered: false, parseHTML: (element) => element.getAttribute("data-asset-id") },
      alt: { default: "", rendered: false, parseHTML: (element) => element.getAttribute("alt") ?? "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "img[data-asset-id]",
        getAttrs: (element) => (assetUrl(element.getAttribute("data-asset-id")) ? null : false),
      },
    ];
  },

  renderHTML({ node }) {
    const { assetId, alt } = node.attrs;
    const src = assetUrl(assetId);
    return ["img", { alt: alt ?? "", ...(src && { src, "data-asset-id": assetId }) }];
  },
});

/** Ends the scene at the caret: the break goes between blocks and the caret starts the next one. */
function breakScene(state: EditorState, tr: Transaction): void {
  const { schema } = state;
  const { $to } = state.selection;
  const rule = schema.nodes.sceneBreak.create();
  const paragraph = schema.nodes.paragraph.create();
  const inTopParagraph = $to.depth === 1 && $to.parent.isTextblock;
  let after: number;

  if (inTopParagraph && $to.parent.content.size === 0) {
    tr.replaceWith($to.before(1), $to.after(1), [rule, paragraph]);
    after = $to.before(1) + rule.nodeSize;
  } else if (inTopParagraph && state.selection.empty && $to.parentOffset === 0) {
    tr.insert($to.before(1), rule);
    after = $to.before(1) + rule.nodeSize;
  } else {
    let at = $to.depth === 0 ? $to.pos : $to.after(1);
    if (inTopParagraph && $to.parentOffset < $to.parent.content.size) {
      tr.split($to.pos);
      at = $to.pos + 1;
    }
    tr.insert(at, rule);
    after = at + rule.nodeSize;
    if (!tr.doc.nodeAt(after)?.isTextblock) tr.insert(after, paragraph);
  }
  tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
}

const SceneBreak = Node.create({
  name: "sceneBreak",
  group: "block",
  atom: true,

  parseHTML() {
    return [{ tag: "hr" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["hr", mergeAttributes(HTMLAttributes, { class: "scene-break" })];
  },

  renderText() {
    return "* * *";
  },

  addCommands() {
    return {
      insertSceneBreak:
        () =>
        ({ state, tr, dispatch }) => {
          if (dispatch) breakScene(state, tr);
          return true;
        },
    };
  },
});

/** Apart from the node: its high priority would make the scene break, not the paragraph, the block an empty text starts with. */
const SceneBreakOnEnter = Extension.create({
  name: "sceneBreakOnEnter",
  // Enter must reach this before the list and paragraph handling does.
  priority: 1100,

  addKeyboardShortcuts() {
    return {
      Enter: () =>
        this.editor.commands.command(({ state, tr, dispatch }) => {
          const { $from, empty } = state.selection;
          if (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph") return false;
          if (!/^(?:\*\*\*|###)\s*$/.test($from.parent.textContent)) return false;
          if (dispatch) {
            const rule = state.schema.nodes.sceneBreak.create();
            tr.replaceWith($from.before(1), $from.after(1), [rule, state.schema.nodes.paragraph.create()]);
            tr.setSelection(TextSelection.create(tr.doc, $from.before(1) + rule.nodeSize + 1)).scrollIntoView();
          }
          return true;
        }),
    };
  },
});

/** Tiptap's own also takes Mod-Enter, which is the scene break shortcut here. */
const HardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  linebreakReplacement: true,

  parseHTML() {
    return [{ tag: "br" }];
  },

  renderHTML() {
    return ["br"];
  },

  renderText() {
    return "\n";
  },

  addKeyboardShortcuts() {
    return {
      "Shift-Enter": () =>
        this.editor.commands.command(({ state, tr, dispatch }) => {
          const { $from, $to } = state.selection;
          if (!$from.parent.inlineContent || !$from.sameParent($to)) return false;
          const marks = state.storedMarks ?? $from.marks();
          if (dispatch) tr.replaceSelectionWith(this.type.create()).ensureMarks(marks).scrollIntoView();
          return true;
        }),
    };
  },
});

const CleanPaste = Extension.create({
  name: "cleanPaste",
  transformPastedHTML: (html) => cleanPastedHtml(html),
});

/** Typing over a selected image or scene break starts a paragraph after it, where ProseMirror would replace it. */
const KeepSelectedBlocks = Extension.create({
  name: "keepSelectedBlocks",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput({ state, dispatch }, _from, _to, text) {
            const { selection, schema, tr } = state;
            if (!(selection instanceof NodeSelection) || !selection.node.isBlock || !selection.node.isAtom) return false;
            tr.insert(selection.to, schema.nodes.paragraph.create(null, schema.text(text)));
            dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1 + text.length)).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

/** Undo, or another window, can take the last block away. Before the editor hears of it there is a blank one again. */
const AlwaysABlock = Extension.create<{ document: Y.Doc | null }>({
  name: "alwaysABlock",
  addOptions: () => ({ document: null }),
  onBeforeCreate() {
    const { document } = this.options;
    if (!document) return;
    const fill = () => fillBlank(document);
    fill();
    document.on("beforeObserverCalls", fill);
    this.editor.on("destroy", () => document.off("beforeObserverCalls", fill));
  },
});

/** The manuscript's schema and editing rules. Without a document it has its own undo history. */
export function manuscriptExtensions(doc?: Y.Doc): Extensions {
  return [
    StarterKit.configure({
      code: false,
      codeBlock: false,
      hardBreak: false,
      horizontalRule: false,
      link: false,
      heading: { levels: [1, 2, 3] },
      dropcursor: { width: 2, color: false, class: "drop-cursor" },
      // It would write an empty paragraph into a chapter that was only opened.
      trailingNode: false,
      ...(doc && { undoRedo: false }),
    }),
    TextAlign.configure({ types: ["paragraph", "heading"] }),
    HardBreak,
    SceneBreak,
    SceneBreakOnEnter,
    Image,
    Link,
    CommentMark,
    KeepSelectedBlocks,
    Typography,
    CleanPaste,
    ...(doc
      ? [AlwaysABlock.configure({ document: doc }), Collaboration.configure({ document: doc, field: YJS_FIELD }), UndoSteps]
      : []),
  ];
}
