import { Editor, type Extensions } from "@tiptap/core";
import { type Plugin, type PluginView, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type * as Y from "yjs";
import { manuscriptExtensions } from "@/lib/editor/extensions";

/**
 * An editor bound to a shared document without a page: Tiptap leaves the plugins and their views out then, and those
 * are what keep the text, the document and the undo history in step.
 */
export function openLive(doc: Y.Doc, extra: Extensions = []) {
  const editor = new Editor({
    element: null,
    extensions: [...manuscriptExtensions(doc), ...extra],
    enableContentCheck: true,
    // Tiptap reads its usual empty start from HTML, which needs a page. The shared document replaces it.
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
  Object.defineProperty(editor, "isDestroyed", { value: false, configurable: true });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));

  let views: PluginView[] = [];
  const view = {
    get state() {
      return editor.state;
    },
    composing: false,
    editable: true,
    hasFocus: () => false,
    dispatch: (tr: typeof editor.state.tr) => editor.view.dispatch(tr),
    updateState: (state: typeof editor.state) => {
      const before = editor.state;
      editor.view.updateState(state);
      views.forEach((one) => one.update?.(view, before));
    },
  } as unknown as EditorView;

  let before = editor.state;
  editor.on("beforeTransaction", () => {
    before = editor.state;
  });
  editor.on("transaction", () => views.forEach((one) => one.update?.(view, before)));
  // The others, such as the one for paste rules, listen to a window.
  const ours = (plugin: Plugin) => /^(y-|comments)/.test((plugin as Plugin & { key: string }).key);
  views = editor.state.plugins.filter(ours).flatMap((plugin) => plugin.spec.view?.(view) ?? []);
  return editor;
}

/** The sync plugin puts the document into the editor one tick after it starts. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

export function select(editor: Editor, from: number, to = from) {
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
}
