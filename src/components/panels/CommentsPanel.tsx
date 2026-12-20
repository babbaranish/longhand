"use client";

import { useEditorState, type Editor as TiptapEditor } from "@tiptap/react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Button, Field, Textarea, useToast } from "@/components/ui";
import { arrange, MAX_COMMENT, updateComment, type ListedComment } from "@/lib/comments/comments";
import {
  cancelDraft, commentDocument, commentsState, deleteComment, finishDraft, leaveComments, setDraftText, showComment,
} from "@/lib/comments/extension";
import { display } from "@/lib/editor/shortcuts";
import { sessions } from "@/lib/manuscript/browser";

const touch = () => matchMedia("(pointer: coarse)").matches;

interface Props {
  editor: TiptapEditor | null;
  /** the open draft */
  documentId: string | null;
  shortcut: string;
}

/** The open chapter's comments. Everything shown here is plain text from the chapter's shared document. */
export function CommentsPanel({ editor, documentId, shortcut }: Props) {
  if (!editor || !documentId) return <p className="text-sm text-ink-soft">Open a chapter to see its comments.</p>;
  return <Comments key={editor.instanceId} editor={editor} documentId={documentId} shortcut={shortcut} />;
}

function Comments({ editor, documentId, shortcut }: { editor: TiptapEditor; documentId: string; shortcut: string }) {
  const toast = useToast();
  const panel = useRef<HTMLDivElement>(null);
  const here = useRef(false);
  const [said, setSaid] = useState({ text: "", count: 0 });
  const say = (text: string) => setSaid(({ count }) => ({ text, count: count + 1 }));
  const { draft, activeId, editable, open, resolved } = useEditorState({
    editor,
    selector: ({ editor: { state, options } }) => {
      const value = commentsState(state);
      const draft = value?.draft && { id: value.draft.id, quote: value.draft.quote, text: value.draft.text };
      const lists = value ? arrange(value.comments, value.places) : { open: [], resolved: [] };
      return { draft, activeId: value?.activeId ?? null, editable: options.editable, ...lists };
    },
  });

  // Closing the panel keeps what was written, and takes the highlight of an empty comment away.
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // React also runs this without closing anything while developing.
      queueMicrotask(() => {
        if (!here.current && !editor.isDestroyed) leaveComments(editor);
      });
    };
  }, [editor]);

  // On a phone this panel may have opened over the words that were selected.
  const draftId = draft?.id;
  useEffect(() => {
    if (draftId && touch()) editor.view.dom.querySelector(".comment-active")?.scrollIntoView({ block: "nearest" });
  }, [editor, draftId]);

  // Asking again with a comment unfinished goes back to its box.
  useEffect(() => {
    const show = ({ id }: { id: string | null }) => {
      if (id === null) panel.current?.querySelector("textarea")?.focus();
    };
    editor.on("showComments", show);
    return () => void editor.off("showComments", show);
  }, [editor]);

  function backToText() {
    // On a touch screen, focus in the text would open the keyboard over this panel.
    if (touch()) panel.current?.focus();
    else editor.commands.focus();
  }

  /** The row goes away with the button that has the focus, so its neighbour takes over first. */
  function passFocus({ currentTarget }: MouseEvent) {
    const row = currentTarget.closest("li");
    const next = row?.nextElementSibling ?? row?.previousElementSibling;
    (next?.querySelector("button") ?? panel.current)?.focus();
  }

  function remove(id: string) {
    const putBack = deleteComment(editor, id);
    // Keeps the chapter's document for as long as the message can be answered, also when another chapter is opened.
    const leave = sessions().open(documentId, () => {});
    toast("Deleted the comment", { action: { label: "Undo", run: putBack }, onClose: leave });
  }

  const rows = (comments: ListedComment[]) =>
    comments.map((comment) => (
      <Row
        key={comment.id} editor={editor} comment={comment} active={comment.id === activeId} editable={editable}
        onDelete={remove} passFocus={passFocus} say={say}
      />
    ));

  return (
    <div ref={panel} role="group" aria-label="Comments" tabIndex={-1} className="flex flex-col gap-4 rounded-sm">
      {/* A new element each time, or the same words twice in a row would be read out once. */}
      <p role="status" className="sr-only"><span key={said.count}>{said.text}</span></p>
      {!editable && <p role="status" className="text-sm text-ink-soft">This chapter can’t be changed right now, and neither can its comments.</p>}
      {draft && (
        <div className="flex flex-col gap-2">
          <Quote text={draft.quote} />
          <CommentBox
            key={draft.id} label="New comment" text={draft.text} editable={editable}
            onText={(text) => setDraftText(editor, text)}
            onSave={() => { if (finishDraft(editor)) say("Comment saved"); backToText(); }}
            onCancel={() => { cancelDraft(editor); backToText(); }}
          />
        </div>
      )}
      {open.length > 0 && <ul aria-label="Comments" className="flex flex-col border-t border-line">{rows(open)}</ul>}
      {!draft && open.length === 0 && (
        <p className="text-sm text-pretty text-ink-soft">
          {`${resolved.length ? "No open comments in this chapter." : "No comments in this chapter yet."} To add one, select some words in the text, then choose Comment or press ${display(shortcut)}. Comments are for you: they are never exported or printed.`}
        </p>
      )}
      {resolved.length > 0 && (
        <details>
          <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium touch:py-3">{`Resolved (${resolved.length})`}</summary>
          <ul aria-label="Resolved comments" className="mt-2 flex flex-col border-t border-line">{rows(resolved)}</ul>
        </details>
      )}
    </div>
  );
}

const Quote = ({ text }: { text: string }) => (
  <span className="line-clamp-3 underline decoration-(--comment-line) decoration-2 underline-offset-2 font-serif text-sm text-ink-soft wrap-anywhere">{text}</span>
);

const when = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function Row({ editor, comment, active, editable, onDelete, passFocus, say }: {
  editor: TiptapEditor;
  comment: ListedComment;
  active: boolean;
  editable: boolean;
  onDelete(id: string): void;
  passFocus(event: MouseEvent): void;
  say(text: string): void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const { id, text, quote, createdAt, resolvedAt, placed } = comment;
  const doc = commentDocument(editor);

  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function stopEditing() {
    setEditing(false);
    // The button comes back with the next drawing.
    requestAnimationFrame(() => editButton.current?.focus());
  }
  function resolve(event: MouseEvent, at: string | null) {
    passFocus(event);
    if (!doc) return;
    updateComment(doc, id, { resolvedAt: at });
    say(at ? "Comment resolved" : "Comment reopened");
  }
  function remove(event: MouseEvent) {
    passFocus(event);
    onDelete(id);
  }

  const words = (
    <>
      {quote && <Quote text={quote} />}
      {!editing && <span className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</span>}
      <span className="text-xs text-ink-soft">
        {[createdAt && when(createdAt), !placed && "The text was deleted"].filter(Boolean).join(". ")}
      </span>
    </>
  );
  return (
    <li
      ref={row}
      aria-current={active || undefined}
      className={`flex flex-col gap-2 border-b border-line py-3 ${active ? "-mx-2 bg-green-wash px-2 outline-2 -outline-offset-2 outline-line-strong" : ""}`}
    >
      {placed ? (
        <button
          type="button"
          onClick={() => showComment(editor, id, { focus: !touch() })}
          className="flex w-full flex-col gap-1.5 rounded-sm text-left"
        >
          {words}
        </button>
      ) : (
        <div className="flex flex-col gap-1.5">{words}</div>
      )}
      {editing ? (
        <CommentBox
          label="Edit comment" text={text} editable={editable} keep
          onSave={(next) => {
            if (doc) updateComment(doc, id, { text: next });
            say("Comment saved");
            stopEditing();
          }}
          onCancel={stopEditing}
        />
      ) : (
        <div role="group" aria-label={`Comment on ${quote || "deleted text"}`} className="flex flex-wrap gap-1">
          {resolvedAt ? (
            <Button variant="quiet" size="sm" className="touch:h-11" disabled={!editable} onClick={(event) => resolve(event, null)}>Reopen</Button>
          ) : (
            <>
              <Button ref={editButton} variant="quiet" size="sm" className="touch:h-11" disabled={!editable} onClick={() => setEditing(true)}>Edit</Button>
              <Button variant="quiet" size="sm" className="touch:h-11" disabled={!editable} onClick={(event) => resolve(event, new Date().toISOString())}>Resolve</Button>
            </>
          )}
          <Button variant="quiet" size="sm" className="touch:h-11" disabled={!editable} onClick={remove}>Delete</Button>
        </div>
      )}
    </li>
  );
}

/** `keep` stores what was typed when the box goes away without an answer, such as when another chapter opens. */
function CommentBox({ label, text: start, editable, keep = false, onText, onSave, onCancel }: {
  label: string;
  text: string;
  editable: boolean;
  keep?: boolean;
  onText?(text: string): void;
  onSave(text: string): void;
  onCancel(): void;
}) {
  const [text, setText] = useState(start);
  const box = useRef<HTMLTextAreaElement>(null);
  const here = useRef(false);
  const unsaved = useRef<(() => void) | null>(null);

  useEffect(() => {
    here.current = true;
    box.current?.focus();
    box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
    return () => {
      here.current = false;
      queueMicrotask(() => {
        if (!here.current) unsaved.current?.();
      });
    };
  }, []);

  const save = () => {
    unsaved.current = null;
    onSave(text);
  };
  const cancel = () => {
    unsaved.current = null;
    onCancel();
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); if (editable) save(); }}>
      <Field label={label}>
        <Textarea
          ref={box} rows={3} value={text} maxLength={MAX_COMMENT} readOnly={!editable}
          onChange={({ target: { value } }) => {
            setText(value);
            onText?.(value);
            if (keep) unsaved.current = () => onSave(value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              if (editable) save();
            }
            // Words that were typed are only given up with the button.
            if (event.key === "Escape" && (!text.trim() || text === start)) {
              event.stopPropagation();
              cancel();
            }
          }}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="touch:h-11" disabled={!editable || !text.trim()}>Save</Button>
        <Button variant="quiet" size="sm" className="touch:h-11" onClick={cancel}>Cancel</Button>
      </div>
    </form>
  );
}
