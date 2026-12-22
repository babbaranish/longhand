"use client";

import type { Extension } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState, type Editor as TiptapEditor } from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions/placeholder";
import { Selection as BlurredSelection } from "@tiptap/extensions/selection";
import { type CSSProperties, useEffect, useEffectEvent, useMemo, useState } from "react";
import type * as Y from "yjs";
import { useToast } from "@/components/ui";
import { CommentTools } from "@/lib/comments/extension";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { addImages, imageFiles, ImageUploads } from "@/lib/editor/images";
import { SearchHighlight } from "@/lib/editor/search-highlight";
import type { EditorFont, Preferences } from "@/lib/types";
import { CaretScroll } from "./caret-scroll";
import { CommentButton } from "./CommentButton";
import { ImageDescription } from "./ImageDescription";
import { setTypewriterScroll, TypewriterScroll } from "./typewriter-scroll";
import "./editor.css";

const FONTS: Record<EditorFont, string> = {
  literata: '"Literata Variable", Georgia, serif',
  instrument: '"Instrument Sans Variable", system-ui, sans-serif',
  "system-serif": '"Iowan Old Style", Palatino, Georgia, serif',
  typewriter: "ui-monospace, Menlo, Consolas, monospace",
};

/** The space under the last line belongs to the text: a click there, at `y`, carries on from the end. */
export function toEndOfText(view: EditorView, y: number): boolean {
  const last = view.dom.lastElementChild;
  if (!view.editable || !last || y <= last.getBoundingClientRect().bottom) return false;
  const { tr, doc, schema } = view.state;
  if (!doc.lastChild?.isTextblock) tr.insert(doc.content.size, schema.nodes.paragraph.create());
  view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
  view.focus();
  return true;
}
function clickBelowText(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.shiftKey || event.target !== view.dom || !toEndOfText(view, event.clientY)) return false;
  event.preventDefault();
  return true;
}

export function Editor({
  doc,
  label,
  preferences,
  projectId,
  editable = true,
  extraExtensions,
  onReady,
}: {
  doc: Y.Doc;
  /** The chapter's name, read out as the name of the text box. */
  label: string;
  preferences: Preferences;
  projectId: string;
  editable?: boolean;
  extraExtensions?: Extension[];
  onReady(editor: TiptapEditor | null): void;
}) {
  const toast = useToast();
  const [unreadableDoc, setUnreadableDoc] = useState<Y.Doc | null>(null);
  const canEdit = editable && unreadableDoc !== doc;

  const extensions = useMemo(
    () => [
      ...manuscriptExtensions(doc),
      Placeholder.configure({ placeholder: "Start writing." }),
      BlurredSelection,
      ImageUploads,
      SearchHighlight,
      CommentTools,
      CaretScroll,
      TypewriterScroll,
      ...(extraExtensions ?? []),
    ],
    [doc, extraExtensions],
  );

  const editorProps = useMemo(() => {
    const add = (view: EditorView, data: DataTransfer | null, pos?: number): boolean => {
      const files = imageFiles(data);
      const editor = (view.dom as HTMLElement & { editor?: TiptapEditor }).editor;
      if (files.length === 0 || !editor) return false;
      void addImages(editor, files, { projectId, pos, onError: (message) => toast(message, { tone: "error" }) });
      return true;
    };
    return {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        "aria-readonly": String(!canEdit),
        class: "manuscript",
        spellcheck: "false",
        // A browser translating the page would write its translation into the manuscript.
        translate: "no",
      },
      handleDOMEvents: { mousedown: clickBelowText },
      // Word puts a picture of the text beside the text itself. The text wins.
      handlePaste: (view: EditorView, event: ClipboardEvent) =>
        !event.clipboardData?.getData("text/plain").trim() && add(view, event.clipboardData),
      handleDrop: (view: EditorView, event: DragEvent, _slice: unknown, moved: boolean) =>
        !moved && !view.dragging && add(view, event.dataTransfer, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos),
    };
  }, [canEdit, label, projectId, toast]);

  const editor = useEditor(
    {
      extensions,
      editorProps,
      editable: canEdit,
      immediatelyRender: false,
      // The page's security policy refuses injected styles. editor.css has them.
      injectCSS: false,
      // Without this, text the schema does not know would be deleted from the shared document.
      enableContentCheck: true,
      onContentError: () => {
        setUnreadableDoc(doc);
        toast("Part of this chapter can't be shown here, so editing is off. Nothing has been lost. Reload the page to try again.", {
          tone: "error",
        });
      },
    },
    [doc],
  );

  const ready = useEffectEvent(onReady);
  useEffect(() => {
    if (!editor) return;
    ready(editor);
    // prosemirror-view 1.44.4 leaves this listener on the page after a scene break or image was selected,
    // which keeps the whole closed chapter in memory. The field is private: check again when upgrading.
    editor.on("destroy", () => {
      const { dom, input } = editor.view as EditorView & { input?: { hideSelectionGuard?: (() => void) | null } };
      if (input?.hideSelectionGuard) dom.ownerDocument.removeEventListener("selectionchange", input.hideSelectionGuard);
    });
    return () => ready(null);
  }, [editor]);

  useEffect(() => {
    if (editor && editor.isEditable !== canEdit) editor.setEditable(canEdit);
  }, [editor, canEdit]);

  useEffect(() => {
    if (editor) setTypewriterScroll(editor, preferences.typewriterScroll);
  }, [editor, preferences.typewriterScroll]);

  const image = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const selection = current?.state.selection as { node?: { type: { name: string }; attrs: { alt?: string } }; from: number } | undefined;
      return current?.isEditable && selection?.node?.type.name === "image"
        ? { pos: selection.from, alt: selection.node.attrs.alt ?? "" }
        : null;
    },
  });

  const style = {
    "--editor-font": FONTS[preferences.editorFont],
    "--editor-size": `${preferences.fontSize}px`,
    "--editor-line": preferences.lineHeight,
    "--editor-width": `${preferences.pageWidth}ch`,
    // The text already leaves 50vh under the last line. With typewriter scrolling that is 55vh, so the last line can reach the middle.
    ...(preferences.typewriterScroll && { paddingBottom: "5vh" }),
  } as CSSProperties;

  return (
    <div className="manuscript-page" style={style}>
      <EditorContent editor={editor} />
      {editor && <CommentButton editor={editor} />}
      {editor && image && <ImageDescription key={image.pos} editor={editor} pos={image.pos} alt={image.alt} />}
    </div>
  );
}
