"use client";

import { useEditorState, type Editor as TiptapEditor } from "@tiptap/react";
import { MessageSquarePlus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { IconButton } from "@/components/ui";
import { canComment, commentsState, leaveComments, startComment } from "@/lib/comments/extension";

/** Beside the line where a selection ends. In the margin, or on a phone below the line, it covers no text. */
export function CommentButton({ editor }: { editor: TiptapEditor }) {
  const box = useRef<HTMLDivElement>(null);
  const open = useRef<TiptapEditor | null>(null);
  const head = useEditorState({
    editor,
    selector: ({ editor: { state, isEditable } }) =>
      isEditable && !commentsState(state)?.draft && canComment(state) ? state.selection.head : null,
  });

  useLayoutEffect(() => {
    const element = box.current;
    const page = element?.parentElement;
    if (!element || !page || head === null) return;
    const place = () => {
      const line = editor.view.coordsAtPos(head);
      const { top } = page.getBoundingClientRect();
      element.style.setProperty("--line-top", `${line.top - top}px`);
      element.style.setProperty("--line-bottom", `${line.bottom - top}px`);
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(page);
    return () => resized.disconnect();
  }, [editor, head]);

  // A comment still being written when the chapter or the page closes is stored with the rest of the text.
  useEffect(() => {
    open.current = editor;
    const leave = () => leaveComments(editor);
    window.addEventListener("pagehide", leave, true);
    return () => {
      window.removeEventListener("pagehide", leave, true);
      open.current = null;
      // React also runs this without closing anything while developing.
      queueMicrotask(() => {
        if (open.current !== editor && !editor.isDestroyed) leave();
      });
    };
  }, [editor]);

  if (head === null) return null;
  return (
    // Pressing the button must not take the selection away from the text.
    <div ref={box} className="comment-button" onMouseDown={(event) => event.preventDefault()}>
      <IconButton label="Comment" onClick={() => startComment(editor)}>
        <MessageSquarePlus aria-hidden="true" size={18} strokeWidth={1.75} />
      </IconButton>
    </div>
  );
}
