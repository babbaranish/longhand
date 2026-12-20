"use client";

import { useEffect, useRef, useState } from "react";
import { Pin } from "lucide-react";
import { Button, Field, Input, Switch, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { errorMessage, leftOverQuickNote, loadQuickNote, saveQuickNote } from "@/lib/entry-draft";
import type { Entry, TreeNode } from "@/lib/types";
import {
  DeletedEntries,
  EntryLinks,
  SaveStatus,
  UnsavedMark,
  trashEntry,
  useEntryDraft,
  useEntryList,
  useReturnFocus,
} from "./EntryLinks";

const rowId = (id: string) => `note-row-${id}`;
const HEADING_ID = "notes-heading";

/** A first line up to this long becomes the note's title. */
const TITLE_MAX = 60;

function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

function QuickNote({
  projectId,
  nodeId,
  disabled,
  onAdded,
}: {
  projectId: string;
  nodeId: string | null;
  disabled: boolean;
  onAdded: (note: Entry) => void;
}) {
  const [text, setText] = useState(() => loadQuickNote(projectId));
  const textRef = useRef(text);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (value: string) => {
    textRef.current = value;
    saveQuickNote(projectId, value);
    setText(value);
  };

  const add = async () => {
    const sent = text;
    const body = sent.trim();
    if (!body || saving) return;
    const firstLine = body.split("\n")[0].trim();
    setSaving(true);
    setError(null);
    try {
      const note = await api<Entry>("/api/entries", {
        method: "POST",
        body: {
          kind: "note",
          projectId,
          title: firstLine.length <= TITLE_MAX ? firstLine : "",
          body,
          nodeIds: nodeId ? [nodeId] : [],
        },
      });
      onAdded(note);
      // Only the sent part goes. Text typed while the request was in flight stays.
      change(leftOverQuickNote(textRef.current, sent));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Field label="New note">
        <Textarea
          rows={3}
          value={text}
          disabled={disabled}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void add();
            }
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="primary" size="sm" busy={saving} disabled={disabled || !text.trim()} onClick={() => void add()}>
          Add note
        </Button>
        <span className="text-sm text-ink-soft">Cmd or Ctrl+Enter also adds it</span>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function NoteEditor({
  note,
  tree,
  allTags,
  onSaved,
  onBack,
  onDeleted,
  onRestore,
}: {
  note: Entry;
  tree: TreeNode[];
  allTags: string[];
  onSaved: (saved: Entry) => void;
  onBack: () => void;
  onDeleted: () => void;
  onRestore: () => void;
}) {
  const toast = useToast();
  const { draft, phase, error, setField, flush, retry } = useEntryDraft(note, onSaved);
  const [tagText, setTagText] = useState(draft.tags.join(", "));
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // A new view starts at its heading, so a screen reader hears what was opened.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const changeTags = (tags: string[]) => {
    setTagText(tags.join(", "));
    setField("tags", tags);
  };

  const toggleTag = (tag: string) =>
    changeTags(draft.tags.includes(tag) ? draft.tags.filter((current) => current !== tag) : [...draft.tags, tag]);

  const remove = async () => {
    setDeleteError(null);
    if (!(await flush())) return;
    try {
      await trashEntry(note.id, "Note deleted.", toast, onRestore);
      onDeleted();
    } catch (err) {
      setDeleteError(errorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex items-center justify-between gap-3">
        <Button variant="quiet" size="sm" onClick={onBack}>
          All notes
        </Button>
        <SaveStatus phase={phase} error={error} onRetry={retry} />
      </div>

      <h2 ref={heading} tabIndex={-1} className="font-serif text-xl text-ink focus:outline-none">
        {draft.title || "Untitled note"}
      </h2>

      <Field label="Title">
        <Input className="font-serif text-lg" value={draft.title} onChange={(event) => setField("title", event.target.value)} />
      </Field>

      <Field label="Text">
        <Textarea rows={10} className="font-serif" value={draft.body} onChange={(event) => setField("body", event.target.value)} />
      </Field>

      <Field label="Tags" hint="Separate tags with commas.">
        <Input
          value={tagText}
          onChange={(event) => {
            setTagText(event.target.value);
            setField("tags", parseTags(event.target.value));
          }}
        />
      </Field>
      {allTags.length > 0 && (
        <div role="group" aria-label="Saved tags" className="flex flex-wrap gap-x-3 gap-y-1">
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={draft.tags.includes(tag)}
              onClick={() => toggleTag(tag)}
              className="min-h-11 text-sm text-ink-soft aria-pressed:text-ink aria-pressed:underline"
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      <Switch checked={draft.pinned} onChange={(pinned) => setField("pinned", pinned)} label="Pinned" />

      <EntryLinks tree={tree} nodeIds={draft.nodeIds} onChange={(nodeIds) => setField("nodeIds", nodeIds)} />

      {deleteError && <p role="alert" className="text-sm text-danger">{deleteError}</p>}
      <Button variant="danger" size="sm" className="self-start" onClick={() => void remove()}>
        Delete note
      </Button>
    </div>
  );
}

export function NotesPanel({
  projectId,
  tree,
  activeNodeId,
}: {
  projectId: string;
  tree: TreeNode[];
  activeNodeId: string | null;
}) {
  const list = useEntryList(projectId, "note");
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [onlyChapter, setOnlyChapter] = useState(false);

  const open = list.entries.find((note) => note.id === openId) ?? null;
  const returnFocusTo = useReturnFocus(openId, HEADING_ID);
  const allTags = [...new Set(list.entries.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b));
  const needle = query.trim().toLowerCase();
  const visible = list.entries
    .filter((note) => !needle || note.title.toLowerCase().includes(needle) || note.body.toLowerCase().includes(needle))
    .filter((note) => !tag || note.tags.includes(tag))
    .filter((note) => !onlyChapter || activeNodeId === null || note.nodeIds.includes(activeNodeId))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));

  if (open) {
    return (
      <NoteEditor
        key={open.id}
        note={open}
        tree={tree}
        allTags={allTags}
        onSaved={(saved) => {
          list.setEntries((notes) => notes.map((note) => (note.id === saved.id ? saved : note)));
          list.refresh();
        }}
        onBack={() => {
          returnFocusTo(rowId(open.id));
          setOpenId(null);
        }}
        onDeleted={() => {
          // Focus goes to the next row in the list as shown, or to the heading when none is left.
          const index = visible.findIndex((note) => note.id === open.id);
          const next = visible[index + 1] ?? visible[index - 1];
          returnFocusTo(next ? rowId(next.id) : HEADING_ID);
          list.setEntries((notes) => notes.filter((note) => note.id !== open.id));
          setOpenId(null);
        }}
        onRestore={list.reload}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5 p-4">
      <h2 id={HEADING_ID} tabIndex={-1} className="font-serif text-lg text-ink focus:outline-none">
        Notes
      </h2>
      <QuickNote
        projectId={projectId}
        nodeId={onlyChapter ? activeNodeId : null}
        disabled={list.loading || list.error !== null}
        onAdded={(note) => list.setEntries((notes) => [note, ...notes])}
      />

      <Field label="Filter notes">
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </Field>

      {allTags.length > 0 && (
        <div role="group" aria-label="Filter by tag" className="flex flex-wrap gap-x-3 gap-y-1">
          {allTags.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={tag === name}
              onClick={() => setTag(tag === name ? null : name)}
              className="min-h-11 text-sm text-ink-soft aria-pressed:text-ink aria-pressed:underline"
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {activeNodeId && <Switch checked={onlyChapter} onChange={setOnlyChapter} label="Only this chapter" />}

      {list.loading && <p role="status" className="text-sm text-ink-soft">Loading notes.</p>}
      {list.error && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className="text-danger">{list.error}</p>
          <Button variant="quiet" size="sm" onClick={list.reload}>
            Try again
          </Button>
        </div>
      )}
      {!list.loading && !list.error && list.entries.length === 0 && (
        <p className="text-sm text-ink-soft">No notes yet. Type a thought above and add it to keep it here.</p>
      )}
      {!list.loading && !list.error && list.entries.length > 0 && visible.length === 0 && (
        <p className="text-sm text-ink-soft">No notes match. Clear the filter to see every note.</p>
      )}
      {!list.loading && !list.error && visible.length > 0 && (
        <ul>
          {visible.map((note) => (
            <li key={note.id}>
              <button
                id={rowId(note.id)}
                type="button"
                onClick={() => setOpenId(note.id)}
                className="flex min-h-11 w-full flex-col gap-1 border-b border-line py-3 text-left"
              >
                <span className="flex items-center gap-2 font-serif text-base text-ink">
                  {note.pinned && <Pin size={14} strokeWidth={1.75} role="img" aria-label="Pinned" />}
                  <span className="truncate">{note.title || "Untitled note"}</span>
                </span>
                {note.body && <span className="line-clamp-2 text-sm text-ink-soft">{note.body}</span>}
                {note.tags.length > 0 && <span className="text-sm text-ink-soft">{note.tags.join(", ")}</span>}
                <UnsavedMark id={note.id} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <DeletedEntries projectId={projectId} kind="note" onRestored={list.reload} />
    </div>
  );
}
