"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/entry-draft";
import type { Asset, Entry, TreeNode } from "@/lib/types";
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

const rowId = (id: string) => `character-row-${id}`;
const HEADING_ID = "characters-heading";

const LINE_FIELDS = [
  { key: "role", label: "Role" },
  { key: "age", label: "Age" },
] as const;

const PARAGRAPH_FIELDS = [
  { key: "appearance", label: "Appearance" },
  { key: "personality", label: "Personality" },
  { key: "background", label: "Background" },
  { key: "motivation", label: "Goals, motivation and fears" },
  { key: "strengths", label: "Strengths" },
  { key: "weaknesses", label: "Weaknesses" },
] as const;

function Portrait({ entry, className }: { entry: Entry; className: string }) {
  const assetId = entry.data.portraitAssetId;
  // Portraits are small local files at a size set by the parent, so next/image adds nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  if (assetId) return <img src={`/api/assets/${assetId}`} alt="" className={`${className} object-cover`} />;
  const initial = entry.title.trim().charAt(0).toUpperCase() || "-";
  return (
    <span aria-hidden className={`${className} flex items-center justify-center border border-line font-serif text-lg text-ink-soft`}>
      {initial}
    </span>
  );
}

function CharacterProfile({
  projectId,
  entry,
  tree,
  onSaved,
  onBack,
  onDeleted,
  onRestore,
}: {
  projectId: string;
  entry: Entry;
  tree: TreeNode[];
  onSaved: (saved: Entry) => void;
  onBack: () => void;
  onDeleted: () => void;
  onRestore: () => void;
}) {
  const toast = useToast();
  const { draft, phase, error, setField, setData, flush, retry } = useEntryDraft(entry, onSaved);
  const heading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [portraitError, setPortraitError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // A new view starts at its heading, so a screen reader hears what was opened.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const remove = async () => {
    setDeleteError(null);
    if (!(await flush())) return;
    try {
      await trashEntry(entry.id, "Character deleted.", toast, onRestore);
      onDeleted();
    } catch (err) {
      setDeleteError(errorMessage(err));
    }
  };

  const uploadPortrait = async (file: File) => {
    setPortraitError(null);
    setUploading(true);
    try {
      const asset = await api<Asset>(`/api/assets?projectId=${projectId}`, { method: "POST", body: file });
      setData({ portraitAssetId: asset.id });
    } catch (err) {
      setPortraitError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex items-center justify-between gap-3">
        <Button variant="quiet" size="sm" onClick={onBack}>
          All characters
        </Button>
        <SaveStatus phase={phase} error={error} onRetry={retry} />
      </div>

      <h2 ref={heading} tabIndex={-1} className="font-serif text-xl text-ink focus:outline-none">
        {draft.title || "Untitled character"}
      </h2>

      <Field label="Name">
        <Input className="font-serif text-lg" value={draft.title} onChange={(event) => setField("title", event.target.value)} />
      </Field>

      <div className="flex items-center gap-3">
        <Portrait entry={draft} className="size-16 shrink-0" />
        <div className="flex flex-col items-start gap-1">
          <Button variant="quiet" size="sm" busy={uploading} onClick={() => fileInput.current?.click()}>
            {draft.data.portraitAssetId ? "Change portrait" : "Add portrait"}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Portrait image"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void uploadPortrait(file);
            }}
          />
          {portraitError && <p role="alert" className="text-sm text-danger">{portraitError}</p>}
        </div>
      </div>

      {LINE_FIELDS.map(({ key, label }) => (
        <Field key={key} label={label}>
          <Input value={draft.data[key] ?? ""} onChange={(event) => setData({ [key]: event.target.value })} />
        </Field>
      ))}

      {PARAGRAPH_FIELDS.map(({ key, label }) => (
        <Field key={key} label={label}>
          <Textarea rows={3} value={draft.data[key] ?? ""} onChange={(event) => setData({ [key]: event.target.value })} />
        </Field>
      ))}

      <Field label="Notes">
        <Textarea rows={5} value={draft.body} onChange={(event) => setField("body", event.target.value)} />
      </Field>

      <EntryLinks tree={tree} nodeIds={draft.nodeIds} onChange={(nodeIds) => setField("nodeIds", nodeIds)} />

      {deleteError && <p role="alert" className="text-sm text-danger">{deleteError}</p>}
      <Button variant="danger" size="sm" className="self-start" onClick={() => void remove()}>
        Delete character
      </Button>
    </div>
  );
}

export function CharactersPanel({
  projectId,
  tree,
}: {
  projectId: string;
  tree: TreeNode[];
  activeNodeId: string | null;
}) {
  const list = useEntryList(projectId, "character");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const open = list.entries.find((entry) => entry.id === openId) ?? null;
  const returnFocusTo = useReturnFocus(openId, HEADING_ID);

  const add = async () => {
    setAdding(true);
    setAddError(null);
    try {
      const created = await api<Entry>("/api/entries", { method: "POST", body: { kind: "character", projectId } });
      list.setEntries((entries) => [...entries, created]);
      setOpenId(created.id);
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  if (open) {
    return (
      <CharacterProfile
        key={open.id}
        projectId={projectId}
        entry={open}
        tree={tree}
        onSaved={(saved) => {
          list.setEntries((entries) => entries.map((entry) => (entry.id === saved.id ? saved : entry)));
          list.refresh();
        }}
        onBack={() => {
          returnFocusTo(rowId(open.id));
          setOpenId(null);
        }}
        onDeleted={() => {
          // Focus goes to the next row, or to the heading when the list is now empty.
          const index = list.entries.findIndex((entry) => entry.id === open.id);
          const next = list.entries[index + 1] ?? list.entries[index - 1];
          returnFocusTo(next ? rowId(next.id) : HEADING_ID);
          list.setEntries((entries) => entries.filter((entry) => entry.id !== open.id));
          setOpenId(null);
        }}
        onRestore={list.reload}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <h2 id={HEADING_ID} tabIndex={-1} className="font-serif text-lg text-ink focus:outline-none">
        Characters
      </h2>
      <Button variant="primary" size="sm" className="self-start" busy={adding} disabled={list.loading || list.error !== null} onClick={() => void add()}>
        Add character
      </Button>
      {addError && <p role="alert" className="text-sm text-danger">{addError}</p>}

      {list.loading && <p role="status" className="text-sm text-ink-soft">Loading characters.</p>}
      {list.error && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className="text-danger">{list.error}</p>
          <Button variant="quiet" size="sm" onClick={list.reload}>
            Try again
          </Button>
        </div>
      )}
      {!list.loading && !list.error && list.entries.length === 0 && (
        <p className="text-sm text-ink-soft">No characters yet. Add one to keep their details close while you write.</p>
      )}
      {!list.loading && !list.error && list.entries.length > 0 && (
        <ul>
          {list.entries.map((entry) => (
            <li key={entry.id}>
              <button
                id={rowId(entry.id)}
                type="button"
                onClick={() => setOpenId(entry.id)}
                className="flex min-h-11 w-full items-center gap-3 border-b border-line py-3 text-left"
              >
                <Portrait entry={entry} className="size-12 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate font-serif text-base text-ink">{entry.title || "Untitled character"}</span>
                  {entry.data.role && <span className="block truncate text-sm text-ink-soft">{entry.data.role}</span>}
                  <UnsavedMark id={entry.id} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <DeletedEntries projectId={projectId} kind="character" onRestored={list.reload} />
    </div>
  );
}
