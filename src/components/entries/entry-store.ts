// The browser's one copy of a book's notes or characters. The list and the open page both read it, and drafts write
// to it while the writer types, so a new name or preview shows everywhere at once.
import { useEffect, useState, useSyncExternalStore } from "react";
import { useToast } from "@/components/ui";
import { api } from "@/lib/api";
import {
  entryNeedsAttention, errorMessage, latestEntry, newOtherCopies, openEntryDraft, subscribeEntryDrafts,
  type EntryDraft,
} from "@/lib/entry-draft";
import type { Entry, EntryKind } from "@/lib/types";

export const ENTRY_SORTS = ["modified", "title", "category"] as const;
export type EntrySort = (typeof ENTRY_SORTS)[number];
type Compare = (a: Entry, b: Entry) => number;

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
/** Empty names come last. */
const byText = (a: string, b: string) => (a && b ? collator.compare(a, b) : Number(!a) - Number(!b));
const newest: Compare = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
const title: Compare = (a, b) => byText(a.title, b.title) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
const category: Compare = (a, b) => byText(a.data.category ?? "", b.data.category ?? "");
const pinned: Compare = (a, b) => Number(b.pinned) - Number(a.pinned);

const ORDER: Record<EntrySort, Compare> = {
  modified: (a, b) => pinned(a, b) || newest(a, b) || title(a, b),
  title: (a, b) => pinned(a, b) || title(a, b),
  category: (a, b) => category(a, b) || pinned(a, b) || newest(a, b) || title(a, b),
};

/** Everything stays where it is. Only new entries get the place that `compare` gives them. */
export function keepOrder(current: Entry[], next: Entry[], compare: Compare): Entry[] {
  const left = new Map(next.map((entry) => [entry.id, entry]));
  const out: Entry[] = [];
  for (const { id } of current) {
    const entry = left.get(id);
    if (entry) out.push(entry);
    left.delete(id);
  }
  for (const entry of left.values()) {
    const at = out.findIndex((other) => compare(entry, other) < 0);
    out.splice(at < 0 ? out.length : at, 0, entry);
  }
  return out;
}

export interface EntriesState {
  loading: boolean;
  error: string | null;
  /** in the order the list shows, which is also the order of previous and next */
  entries: Entry[];
  sort: EntrySort;
}

export class EntryList {
  private state: EntriesState;
  private listeners = new Set<() => void>();
  private holds = 0;
  private reading = false;
  private again = false;
  private known = new Set<string>();
  private tell: (message: string) => void = () => {};

  constructor(
    private readonly kind: EntryKind,
    private readonly read: () => Promise<Entry[]>,
  ) {
    this.state = { loading: true, error: null, entries: [], sort: kind === "note" ? "modified" : "title" };
  }

  // Arrow properties so React's useSyncExternalStore can hold them without binding.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getState = (): EntriesState => this.state;

  onMessage(tell: (message: string) => void) {
    this.tell = tell;
  }

  /** Keeps the order as it is while an entry is open, so that saving it does not change which one is next. */
  hold(): () => void {
    this.holds += 1;
    return () => {
      this.holds -= 1;
      this.show(this.state.entries);
    };
  }

  sortBy(sort: EntrySort) {
    this.set({ sort });
    this.show(this.state.entries, true);
  }

  /** Adds an entry that was just made or restored. */
  put(entry: Entry) {
    // An answer that is on its way may not have it yet.
    if (this.reading) this.again = true;
    this.known.add(entry.id);
    this.show([...this.state.entries.filter(({ id }) => id !== entry.id), entry]);
  }

  remove(id: string) {
    if (this.reading) this.again = true;
    this.show(this.state.entries.filter((entry) => entry.id !== id));
  }

  /** A draft changed. After a save the list is read again, which finds a copy the server may have kept. */
  follow(entry: Entry) {
    const before = this.state.entries.find(({ id }) => id === entry.id);
    if (!before) return;
    this.show(this.state.entries.map((other) => (other === before ? entry : other)), before.pinned !== entry.pinned);
    if (before.updatedAt !== entry.updatedAt) this.refresh();
  }

  /** Reads the entries, unless that is already happening. */
  load() {
    if (!this.reading) void this.fetch();
  }

  /** Reads them again from the start, because something changed. */
  refresh() {
    if (this.reading) this.again = true;
    else void this.fetch();
  }

  /** After the first read failed. */
  retry() {
    this.set({ loading: true, error: null });
    this.load();
  }

  private async fetch() {
    this.reading = true;
    do {
      this.again = false;
      try {
        const saved = await this.read();
        // Something changed while this answer was on its way, so it may be out of date already.
        if (!this.again) this.take(saved);
      } catch (error) {
        // Later reads fail quietly: what is shown is still right, and the next save reads again.
        if (this.state.loading) this.set({ loading: false, error: errorMessage(error) });
      }
    } while (this.again);
    this.reading = false;
  }

  private take(saved: Entry[]) {
    const first = this.state.loading || this.state.error !== null;
    const copies = first ? [] : newOtherCopies(this.known, saved);
    saved.forEach(({ id }) => this.known.add(id));
    this.state = { ...this.state, loading: false, error: null };
    this.show(saved.map(latestEntry), first);
    if (copies.length > 0) this.tell(`This ${this.kind} was also changed somewhere else. Both copies are kept.`);
  }

  private show(entries: Entry[], sort = false) {
    const compare = ORDER[this.state.sort];
    const held = this.holds > 0 && !sort;
    this.set({ entries: held ? keepOrder(this.state.entries, entries, compare) : [...entries].sort(compare) });
  }

  private set(patch: Partial<EntriesState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

const lists = new Map<string, EntryList>();
const listKey = (projectId: string | null, kind: EntryKind) => `${projectId}:${kind}`;

export function entryList(projectId: string, kind: EntryKind): EntryList {
  const key = listKey(projectId, kind);
  const list = lists.get(key) ?? new EntryList(kind, () => api(`/api/entries?projectId=${projectId}&kind=${kind}`));
  // On the server every visitor would share this map.
  if (typeof window !== "undefined") lists.set(key, list);
  return list;
}

subscribeEntryDrafts((draft) => {
  if (!draft) return lists.clear();
  const { entry } = draft.getState();
  lists.get(listKey(entry.projectId, entry.kind))?.follow(entry);
});

/** The entries of one kind in a book. Every component that calls this shares the same ones. */
export function useEntries(projectId: string, kind: EntryKind) {
  const toast = useToast();
  const list = entryList(projectId, kind);
  const state = useSyncExternalStore(list.subscribe, list.getState, list.getState);
  useEffect(() => list.load(), [list]);
  useEffect(() => list.onMessage(toast), [list, toast]);
  return { list, retry: () => list.retry(), ...state };
}

/**
 * Edits one entry through its shared draft. Opening the same entry again returns the same draft, so unsaved text is
 * still there after the page was closed. Both are null until the entry is loaded.
 */
export function useEntryDraft(id: string, entry: Entry | null) {
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  // An open draft stays when its entry leaves the list, for example deleted on another device while text is unsaved here.
  if (draft?.id !== id && (draft || entry)) setDraft(entry && openEntryDraft(entry));

  const state = useSyncExternalStore(draft?.subscribe ?? never, draft?.getState ?? nothing, nothing);
  useEffect(() => {
    if (!draft) return;
    draft.attach();
    return () => draft.detach();
  }, [draft]);
  return { draft, state };
}
const never = () => () => {};
const nothing = () => null;

export async function addEntry(list: EntryList, body: Partial<Entry>): Promise<Entry> {
  const created = await api<Entry>("/api/entries", { method: "POST", body });
  list.put(created);
  return created;
}

export function togglePin(entry: Entry) {
  const draft = openEntryDraft(entry);
  draft.change("pinned", !entry.pinned);
  void draft.flush();
}

export async function restoreEntry(list: EntryList, id: string) {
  const restored = await api<Entry>(`/api/entries/${id}`, { method: "PATCH", body: { deleted: false } });
  list.put(restored);
  // Text that did not reach the server before the entry was deleted.
  if (entryNeedsAttention(id)) void openEntryDraft(restored).retryNow();
}

/** Moves an entry to the bin, without asking, because Undo brings it back. */
export async function trashEntry(list: EntryList, entry: Entry, toast: ReturnType<typeof useToast>) {
  await api(`/api/entries/${entry.id}`, { method: "PATCH", body: { deleted: true } });
  list.remove(entry.id);
  toast(entry.kind === "note" ? "Note deleted." : "Character deleted.", {
    action: {
      label: "Undo",
      run: () => {
        restoreEntry(list, entry.id).catch((error: unknown) => toast(errorMessage(error), { tone: "error" }));
      },
    },
  });
}
