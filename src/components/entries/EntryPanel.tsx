"use client";

import { Pin } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { DeletedEntries, linkable, UnsavedMark } from "@/components/panels/EntryLinks";
import { Button, Field, IconButton, Input, Select, Switch, Textarea } from "@/components/ui";
import { collectQuickNotes, errorMessage, leftOverQuickNote, loadQuickNote, saveQuickNote } from "@/lib/entry-draft";
import type { Entry, EntryKind, TreeNode } from "@/lib/types";
import { entryName, entryTime } from "./EntryBody";
import { addEntry, togglePin, useEntries, type EntryList, type EntrySort } from "./entry-store";
import { Portrait } from "./Portrait";

export interface EntryPanelProps {
  projectId: string;
  nodes: TreeNode[];
  /** the open chapter, scene or page */
  currentNodeId: string | null;
  /** the entry that fills the page, marked in the list */
  openId: string | null;
  onOpen(id: string, options: { editing: boolean }): void;
}

/** A first line up to this long becomes the note's title. */
const TITLE_MAX = 60;
const PREVIEW_MAX = 300;
const inUse = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));
const categoryOf = (entry: Entry) => entry.data.category?.trim() ?? "";

/** "Add note" keeps the thought and leaves the page alone. "Add and open" goes on to the whole note, also an empty one. */
function NewNote({ projectId, nodeId, list, disabled, onOpen }: {
  projectId: string;
  nodeId: string | null;
  list: EntryList;
  disabled: boolean;
  onOpen(id: string): void;
}) {
  const [text, setText] = useState(() => loadQuickNote(projectId));
  const textRef = useRef(text);
  const touched = useRef(false);
  const [saving, setSaving] = useState<"keep" | "open" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const change = (value: string) => {
    textRef.current = value;
    saveQuickNote(projectId, value);
    setText(value);
  };

  useEffect(() => {
    let open = true;
    void collectQuickNotes(projectId, () => !open || touched.current, (found) => {
      textRef.current = found;
      setText(found);
    });
    return () => {
      open = false;
    };
  }, [projectId]);

  const add = async (then: "keep" | "open") => {
    const sent = text;
    const body = sent.trim();
    if (saving || disabled || (!body && then === "keep")) return;
    const firstLine = body.split("\n")[0].trim();
    setSaving(then);
    setError(null);
    try {
      const note = await addEntry(list, {
        kind: "note",
        projectId,
        title: firstLine.length <= TITLE_MAX ? firstLine : "",
        body,
        nodeIds: nodeId ? [nodeId] : [],
      });
      // Only the sent part goes. Text typed while the request was in flight stays.
      change(leftOverQuickNote(textRef.current, sent));
      if (then === "open") onOpen(note.id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Field label="New note">
        <Textarea
          rows={3}
          value={text}
          disabled={disabled}
          onChange={(event) => {
            touched.current = true;
            change(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void add("keep");
            }
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" busy={saving === "keep"} disabled={disabled || !text.trim()} onClick={() => void add("keep")}>Add note</Button>
        <Button variant="outline" size="sm" busy={saving === "open"} disabled={disabled} onClick={() => void add("open")}>Add and open</Button>
        <span className="text-sm text-ink-soft pointer-coarse:hidden">Cmd or Ctrl+Enter also adds it</span>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function NewCharacter({ projectId, list, disabled, onOpen }: {
  projectId: string;
  list: EntryList;
  disabled: boolean;
  onOpen(id: string): void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setAdding(true);
    setError(null);
    try {
      onOpen((await addEntry(list, { kind: "character", projectId })).id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setAdding(false);
    }
  };
  return (
    <>
      <Button size="sm" className="self-start" busy={adding} disabled={disabled} onClick={() => void add()}>Add character</Button>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </>
  );
}

// Memoized, because the list redraws with every key typed into the open entry and only its own row changes.
const Row = memo(function Row({ entry, open, onOpen }: { entry: Entry; open: boolean; onOpen: EntryPanelProps["onOpen"] }) {
  const nameId = `entry-name-${entry.id}`;
  const category = categoryOf(entry);
  return (
    <li className="flex items-start gap-1 border-b border-line">
      <button
        id={`entry-row-${entry.id}`}
        type="button"
        aria-current={open || undefined}
        onClick={() => onOpen(entry.id, { editing: false })}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 border-l-2 border-transparent py-3 pl-2 text-left aria-[current]:border-green forced-colors:not-aria-[current]:border-[Canvas]"
      >
        {entry.kind === "character" && <Portrait entry={entry} className="size-12 text-lg" />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={nameId} className="truncate font-serif text-base text-ink">{entryName(entry)}</span>
          {entry.kind === "character" ? (
            entry.data.role?.trim() && <span className="truncate text-sm text-ink-soft">{entry.data.role}</span>
          ) : (
            <>
              {entry.body.trim() && <span className="line-clamp-2 text-sm break-words text-ink-soft">{entry.body.trim().slice(0, PREVIEW_MAX)}</span>}
              <span className="text-xs break-words text-ink-soft">
                {category && `${category}, `}
                <time dateTime={entry.updatedAt}>{entryTime(entry.updatedAt)}</time>
              </span>
            </>
          )}
          <UnsavedMark id={entry.id} />
        </span>
      </button>
      <IconButton label="Pin" active={entry.pinned} aria-describedby={nameId} className="mt-2" onClick={() => togglePin(entry)}>
        <Pin aria-hidden="true" size={16} strokeWidth={1.75} fill={entry.pinned ? "currentColor" : "none"} />
      </IconButton>
    </li>
  );
});

function Filter({ label, all, options, value, onChange }: {
  label: string;
  all: string;
  options: string[];
  value: string;
  onChange(value: string): void;
}) {
  if (options.length === 0) return null;
  return (
    <Field label={label}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {options.map((name) => <option key={name} value={name}>{name}</option>)}
      </Select>
    </Field>
  );
}

/** The characters or the notes of a book, beside the page. Choosing one opens it over the page. */
export function EntryPanel({ kind, projectId, nodes, currentNodeId, openId, onOpen }: EntryPanelProps & { kind: EntryKind }) {
  const { list, entries, loading, error, sort, retry } = useEntries(projectId, kind);
  const [query, setQuery] = useState("");
  const [wantedTag, setTag] = useState("");
  const [wantedCategory, setCategory] = useState("");
  const [onlyChapter, setOnlyChapter] = useState(false);

  const tags = inUse(entries.flatMap((entry) => entry.tags));
  const categories = inUse(entries.map(categoryOf).filter(Boolean));
  // A tag or category that is no longer used cannot be chosen, so it does not filter either.
  const tag = tags.includes(wantedTag) ? wantedTag : "";
  const category = categories.includes(wantedCategory) ? wantedCategory : "";
  const nodeId = linkable(nodes).some((node) => node.id === currentNodeId) ? currentNodeId : null;

  const needle = query.trim().toLowerCase();
  const matches = (entry: Entry) =>
    [entry.title, entry.body, entry.data.role, entry.data.category, ...entry.tags].some((text) => text?.toLowerCase().includes(needle));
  const shown = entries.filter(
    (entry) =>
      (!needle || matches(entry)) &&
      (!tag || entry.tags.includes(tag)) &&
      (!category || categoryOf(entry) === category) &&
      (!onlyChapter || !nodeId || entry.nodeIds.includes(nodeId)),
  );
  const groups = new Map<string, Entry[]>();
  for (const entry of shown) {
    const name = sort === "category" ? categoryOf(entry) : "";
    groups.set(name, [...(groups.get(name) ?? []), entry]);
  }

  const ready = !loading && !error;
  const startEditing = (id: string) => onOpen(id, { editing: true });
  const add = { projectId, list, disabled: !ready, onOpen: startEditing };
  return (
    <div className="flex flex-col gap-4 p-4">
      {kind === "note" ? <NewNote {...add} nodeId={onlyChapter ? nodeId : null} /> : <NewCharacter {...add} />}

      {ready && entries.length > 0 && (
        <div className="flex flex-col gap-3">
          <Field label={`Search ${kind}s`}>
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-3 *:flex-auto">
            {kind === "note" && (
              <Field label="Sort by">
                <Select value={sort} onChange={(event) => list.sortBy(event.target.value as EntrySort)}>
                  <option value="modified">Last modified</option>
                  <option value="title">Title</option>
                  <option value="category">Category</option>
                </Select>
              </Field>
            )}
            <Filter label="Show category" all="All" options={categories} value={category} onChange={setCategory} />
            <Filter label="Show tag" all="All" options={tags} value={tag} onChange={setTag} />
          </div>
          {nodeId && <Switch checked={onlyChapter} onChange={setOnlyChapter} label="Only this chapter" />}
        </div>
      )}

      {loading && <p role="status" className="text-sm text-ink-soft">Loading {kind}s.</p>}
      {error && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className="text-danger">{error}</p>
          <Button variant="quiet" size="sm" onClick={retry}>Try again</Button>
        </div>
      )}
      {ready && entries.length === 0 && (
        <p className="text-sm text-ink-soft">
          {kind === "note"
            ? "No notes yet. Type a thought above and add it to keep it here."
            : "No characters yet. Add one to keep their details close while you write."}
        </p>
      )}
      {ready && entries.length > 0 && shown.length === 0 && (
        <p className="text-sm text-ink-soft">No {kind}s match. Clear the search and filters to see every {kind}.</p>
      )}
      {ready && [...groups].map(([name, members]) => (
        <div key={name}>
          {sort === "category" && <h3 className="text-sm font-medium break-words text-ink">{name || "No category"}</h3>}
          <ul>{members.map((entry) => <Row key={entry.id} entry={entry} open={entry.id === openId} onOpen={onOpen} />)}</ul>
        </div>
      ))}
      <DeletedEntries projectId={projectId} kind={kind} list={list} />
    </div>
  );
}
