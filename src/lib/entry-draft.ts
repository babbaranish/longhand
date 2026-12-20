// Saves notes and characters. Framework-free: the hook in the panels only subscribes to it.
import { api } from "./api";
import type { Entry } from "./types";

export type SaveKey = "title" | "body" | "data" | "tags" | "pinned" | "nodeIds";
export type SavePhase = "saved" | "saving" | "error";
export type DraftFields = Pick<Entry, SaveKey>;
/** `basedOn` is the updatedAt of the copy the edit started from. The server keeps the other copy if it moved on. */
export type DraftPatch = Partial<DraftFields> & { basedOn?: string };
export interface DraftState {
  entry: Entry;
  phase: SavePhase;
  error: string | null;
}

export interface DraftDeps {
  patch(id: string, body: DraftPatch): Promise<Entry>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  onAttach?(draft: EntryDraft): void;
  onIdle?(draft: EntryDraft): void;
  onChange?(): void;
}

export const DEBOUNCE_MS = 600;
/** Longest wait before the first unsent edit is sent, however long typing lasts. */
const MAX_WAIT_MS = 5_000;
/** Unsaved text is written to storage at most this often while typing. */
const PERSIST_EVERY_MS = 300;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const STORAGE_PREFIX = "longhand:entry:";
const SAVE_KEYS: SaveKey[] = ["title", "body", "data", "tags", "pinned", "nodeIds"];
const CONFLICT_KEYS: SaveKey[] = ["title", "body", "data"];
const QUICK_PREFIX = "longhand:quick-note:";
const OTHER_COPY_SUFFIX = " (other copy)";

export const storageKey = (id: string) => `${STORAGE_PREFIX}${id}`;

function pick(entry: Entry, keys: SaveKey[]): Partial<DraftFields> {
  return Object.fromEntries(keys.map((key) => [key, entry[key]])) as Partial<DraftFields>;
}

/** Copies the server kept when an edit was based on an older copy. Only ones not seen before count. */
export function newOtherCopies(known: Set<string>, entries: Entry[]): Entry[] {
  return entries.filter((entry) => !known.has(entry.id) && entry.title.endsWith(OTHER_COPY_SUFFIX));
}

/** The part of the quick note that was not sent: text typed while the request was in flight. */
export function leftOverQuickNote(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}

/** Checks stored values before they go back into a draft. The server checks them again. */
function isSaveValue(key: SaveKey, value: unknown): boolean {
  switch (key) {
    case "title":
    case "body":
      return typeof value === "string";
    case "pinned":
      return typeof value === "boolean";
    case "tags":
    case "nodeIds":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    case "data":
      return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

/**
 * One entry's text and its saving. Edits are sent one request at a time, in order. A response
 * never replaces the text, so typing that happened while a request was in flight is kept.
 */
export class EntryDraft {
  readonly id: string;
  attached = 0;
  private onSavedListener: (saved: Entry) => void = () => {};

  private readonly deps: DraftDeps;
  private entry: Entry;
  private basedOn: string;
  private phase: SavePhase = "saved";
  private error: string | null = null;
  private dirty = new Set<SaveKey>();
  private inFlight = new Set<SaveKey>();
  private running: Promise<boolean> | null = null;
  private debounce: unknown = null;
  private firstChange: number | null = null;
  private persistTimer: unknown = null;
  private retry: unknown = null;
  private backoff = RETRY_MIN_MS;
  private disposed = false;
  private listeners = new Set<() => void>();
  private snapshot: DraftState;

  constructor(id: string, entry: Entry, deps: DraftDeps) {
    this.id = id;
    this.entry = entry;
    this.basedOn = entry.updatedAt;
    this.deps = deps;
    this.snapshot = { entry, phase: this.phase, error: this.error };
  }

  // Arrow properties so React's useSyncExternalStore can hold them without binding.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): DraftState => this.snapshot;

  /** Where confirmed entries go. Set by the latest editor, so it can change between mounts. */
  setOnSaved(listener: (saved: Entry) => void) {
    this.onSavedListener = listener;
  }

  change<K extends SaveKey>(key: K, value: Entry[K]) {
    this.entry = { ...this.entry, [key]: value } as Entry;
    this.dirty.add(key);
    this.phase = "saving";
    this.scheduleSave();
    this.persistSoon();
    this.emit();
  }

  /** Saves now. Resolves true when everything typed so far is saved. */
  flush(): Promise<boolean> {
    this.cancelSave();
    return this.save();
  }

  /** Each key restarts the 600 ms wait, but the first unsent edit is never older than MAX_WAIT_MS. */
  private scheduleSave() {
    const now = Date.now();
    if (this.firstChange === null) this.firstChange = now;
    const wait = Math.min(DEBOUNCE_MS, this.firstChange + MAX_WAIT_MS - now);
    this.deps.clearTimer(this.debounce);
    this.debounce = this.deps.setTimer(() => {
      this.debounce = null;
      this.firstChange = null;
      void this.save();
    }, Math.max(0, wait));
  }

  private cancelSave() {
    this.deps.clearTimer(this.debounce);
    this.debounce = null;
    this.firstChange = null;
  }

  /** Keeps a crash mid-burst from losing typing: the latest text reaches storage a few times a second. */
  private persistSoon() {
    if (this.persistTimer !== null || this.disposed) return;
    this.persistTimer = this.deps.setTimer(() => {
      this.persistTimer = null;
      this.persist();
    }, PERSIST_EVERY_MS);
  }

  /** Retries now and resets the backoff. */
  retryNow(): Promise<boolean> {
    this.deps.clearTimer(this.retry);
    this.retry = null;
    this.backoff = RETRY_MIN_MS;
    return this.save();
  }

  /** Text not yet confirmed by the server, including text being sent right now. */
  unsavedKeys(): SaveKey[] {
    return SAVE_KEYS.filter((key) => this.dirty.has(key) || this.inFlight.has(key));
  }

  pending(): boolean {
    return this.unsavedKeys().length > 0 || this.running !== null;
  }

  attach() {
    this.attached += 1;
    this.deps.onAttach?.(this);
  }

  detach() {
    this.attached -= 1;
    if (this.attached === 0 && !this.pending()) this.deps.onIdle?.(this);
  }

  /** The page is being hidden: keep unsaved text in storage in case the page never comes back. */
  hide() {
    this.persist();
  }

  /** Loads text left in storage by an earlier page and saves it. */
  restore() {
    const storage = this.deps.storage;
    if (!storage) return;
    let raw: string | null = null;
    try {
      raw = storage.getItem(storageKey(this.id));
    } catch {
      return;
    }
    if (!raw) return;

    let fields: Record<string, unknown> = {};
    try {
      const stored = JSON.parse(raw) as { fields?: unknown; basedOn?: unknown } | null;
      if (typeof stored?.basedOn === "string") this.basedOn = stored.basedOn;
      if (typeof stored?.fields === "object" && stored.fields !== null) fields = stored.fields as Record<string, unknown>;
    } catch {
      // Unreadable text is dropped below, with the key.
    }
    for (const key of SAVE_KEYS) {
      if (isSaveValue(key, fields[key])) {
        this.entry = { ...this.entry, [key]: fields[key] } as Entry;
        this.dirty.add(key);
      }
    }
    if (this.dirty.size === 0) {
      this.persist();
      return;
    }
    this.emit();
    void this.save();
  }

  /** Stops timers. Used when every draft is cleared, for example on sign out. */
  dispose() {
    this.disposed = true;
    this.cancelSave();
    this.deps.clearTimer(this.persistTimer);
    this.deps.clearTimer(this.retry);
    this.persistTimer = null;
    this.retry = null;
    this.dirty.clear();
    this.inFlight.clear();
    this.listeners.clear();
  }

  private save(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (!this.running) {
      // The reset runs in finally, after the promise is stored, so a run that ends at once still clears it.
      this.running = this.run().finally(() => {
        this.running = null;
        if (!this.pending() && this.attached === 0) this.deps.onIdle?.(this);
      });
    }
    return this.running;
  }

  private async run(): Promise<boolean> {
    this.phase = "saving";
    this.emit();
    while (this.dirty.size > 0) {
      const keys = [...this.dirty];
      keys.forEach((key) => {
        this.dirty.delete(key);
        this.inFlight.add(key);
      });
      try {
        const body: DraftPatch = pick(this.entry, keys);
        if (keys.some((key) => CONFLICT_KEYS.includes(key))) body.basedOn = this.basedOn;
        const confirmed = await this.deps.patch(this.id, body);
        keys.forEach((key) => this.inFlight.delete(key));
        this.basedOn = confirmed.updatedAt;
        this.onSavedListener(confirmed);
      } catch (error) {
        keys.forEach((key) => {
          this.inFlight.delete(key);
          this.dirty.add(key);
        });
        if (this.disposed) return false;
        this.phase = "error";
        this.error = errorMessage(error);
        this.persist();
        this.scheduleRetry();
        this.emit();
        return false;
      }
    }
    this.deps.clearTimer(this.retry);
    this.retry = null;
    this.backoff = RETRY_MIN_MS;
    this.phase = "saved";
    this.error = null;
    this.persist();
    this.emit();
    return true;
  }

  private scheduleRetry() {
    this.deps.clearTimer(this.retry);
    this.retry = this.deps.setTimer(() => {
      this.retry = null;
      void this.save();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, RETRY_MAX_MS);
  }

  /** Writes unsaved fields to storage, or removes the key when nothing is unsaved. Storage can fail; text stays in memory. */
  private persist() {
    const storage = this.deps.storage;
    if (!storage || this.disposed) return;
    const keys = this.unsavedKeys();
    try {
      if (keys.length === 0) storage.removeItem(storageKey(this.id));
      else storage.setItem(storageKey(this.id), JSON.stringify({ fields: pick(this.entry, keys), basedOn: this.basedOn }));
    } catch {
      // Quota or blocked storage. The draft still retries from memory.
    }
  }

  private emit() {
    this.snapshot = { entry: this.entry, phase: this.phase, error: this.error };
    this.listeners.forEach((listener) => listener());
    this.deps.onChange?.();
  }
}

// Module-level registry: a draft with unsaved text stays here after its editor unmounts, so reopening the entry finds it.
const drafts = new Map<string, EntryDraft>();
const registryListeners = new Set<() => void>();

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function storedKeys(): string[] {
  const storage = browserStorage();
  if (!storage) return [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(STORAGE_PREFIX) || key?.startsWith(QUICK_PREFIX)) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

export function defaultDraftDeps(): DraftDeps {
  return {
    patch: (id, body) => api<Entry>(`/api/entries/${id}`, { method: "PATCH", body }),
    storage: browserStorage(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onAttach: (draft) => {
      if (!drafts.has(draft.id)) drafts.set(draft.id, draft);
    },
    onIdle: (draft) => {
      if (drafts.get(draft.id) === draft) drafts.delete(draft.id);
    },
    onChange: () => registryListeners.forEach((listener) => listener()),
  };
}

/** The draft for an entry. Reuses one that is still open or unsaved, otherwise starts from the server copy. */
export function openEntryDraft(entry: Entry, deps: DraftDeps = defaultDraftDeps()): EntryDraft {
  const existing = drafts.get(entry.id);
  if (existing) return existing;
  const draft = new EntryDraft(entry.id, entry, deps);
  drafts.set(entry.id, draft);
  draft.restore();
  return draft;
}

/** True while any text is unsaved, in memory or in storage. Sign out should check this first. */
export function hasUnsavedEntries(): boolean {
  for (const draft of drafts.values()) {
    if (draft.pending()) return true;
  }
  return quickNoteMemory.size > 0 || storedKeys().length > 0;
}

// Quick note text is unsaved until its note is created, so it lives in storage like an entry draft.
const quickNoteMemory = new Map<string, string>();
const quickNoteKey = (projectId: string) => `${QUICK_PREFIX}${projectId}`;

export function loadQuickNote(projectId: string): string {
  const remembered = quickNoteMemory.get(projectId);
  if (remembered !== undefined) return remembered;
  try {
    return browserStorage()?.getItem(quickNoteKey(projectId)) ?? "";
  } catch {
    return "";
  }
}

/** Empty text removes the note's text from memory and storage. Storage can fail; memory still keeps the text. */
export function saveQuickNote(projectId: string, text: string): void {
  if (text.trim()) quickNoteMemory.set(projectId, text);
  else quickNoteMemory.delete(projectId);
  try {
    const storage = browserStorage();
    if (text.trim()) storage?.setItem(quickNoteKey(projectId), text);
    else storage?.removeItem(quickNoteKey(projectId));
  } catch {
    // Quota or blocked storage. Memory keeps the text for this session.
  }
}

/** Whether an entry's row should say its text is not saved: the last save failed, or text waits in storage. */
export function entryNeedsAttention(id: string): boolean {
  const draft = drafts.get(id);
  if (draft) return draft.getState().phase === "error";
  const storage = browserStorage();
  try {
    return storage !== null && storage.getItem(storageKey(id)) !== null;
  } catch {
    return false;
  }
}

export function subscribeEntryDrafts(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => {
    registryListeners.delete(listener);
  };
}

/** Forgets every draft and removes stored text. Call only after the user has confirmed that unsaved text may go. */
export function clearEntryDrafts(): void {
  for (const draft of drafts.values()) draft.dispose();
  drafts.clear();
  quickNoteMemory.clear();
  const storage = browserStorage();
  for (const key of storedKeys()) {
    try {
      storage?.removeItem(key);
    } catch {
      // Storage blocked: nothing more can be done here.
    }
  }
  registryListeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  const retryFailed = () => {
    for (const draft of drafts.values()) {
      if (draft.getState().phase === "error") void draft.retryNow();
    }
  };
  const hideAll = () => {
    for (const draft of drafts.values()) draft.hide();
  };
  window.addEventListener("online", retryFailed);
  window.addEventListener("pagehide", hideAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hideAll();
  });
}
