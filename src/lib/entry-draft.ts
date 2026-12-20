// Saves notes and characters. Framework-free: the hooks in src/components/entries only subscribe to it.
import { ApiError, api } from "./api";
import { IDLE, type SaveInfo } from "./save-info";
import type { Entry, EntryData, EntryKind } from "./types";
import { entryUpdate } from "./validation";

export type SaveKey = "title" | "body" | "data" | "tags" | "pinned" | "nodeIds";
/** What is saved, or refused, on its own. Each character field counts separately, so one of them cannot hold up the rest. */
export type FieldKey = Exclude<SaveKey, "data"> | keyof EntryData;
export type DraftFields = Pick<Entry, SaveKey>;
/** `basedOn` is the updatedAt of the copy the edit started from. The server keeps the other copy if it moved on. */
export type DraftPatch = Partial<DraftFields> & { basedOn?: string };
export interface DraftState extends SaveInfo {
  entry: Entry;
  /** Fields that cannot be saved as they are, with the reason in words for the writer. */
  problems: Partial<Record<FieldKey, string>>;
}

export interface DraftDeps {
  patch(id: string, body: DraftPatch): Promise<Entry>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> | null;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  onAttach?(draft: EntryDraft): void;
  onIdle?(draft: EntryDraft): void;
  onChange?(draft: EntryDraft): void;
}

export const DEBOUNCE_MS = 600;
/** Longest wait before the first unsent edit is sent, however long typing lasts. */
const MAX_WAIT_MS = 5_000;
/** Unsaved text is written to storage at most this often while typing. */
const PERSIST_EVERY_MS = 300;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const STORAGE_PREFIX = "longhand:entry:";
const LABELS: Record<FieldKey, string> = {
  title: "Title",
  body: "Text",
  tags: "Tags",
  pinned: "Pin",
  nodeIds: "Linked chapters",
  category: "Category",
  portraitAssetId: "Portrait",
  age: "Age",
  role: "Role",
  appearance: "Physical appearance",
  personality: "Personality",
  background: "Background",
  relationships: "Relationships",
  motivation: "Goals, motivation and fears",
  strengths: "Strengths",
  weaknesses: "Weaknesses",
  development: "Development",
};
const FIELD_KEYS = Object.keys(LABELS) as FieldKey[];
/** Not text, so a change to one never makes the server keep a second copy. */
const QUIET_KEYS: FieldKey[] = ["tags", "pinned", "nodeIds"];
/** The server looked at the data and said no. Sending the same again gets the same answer. */
const REFUSED = ["invalid", "too_large", "not_found", "forbidden"];
const QUICK_PREFIX = "longhand:quick-note:";
const OTHER_COPY_SUFFIX = " (other copy)";

/** Every tab keeps its own copy of unsent text, so that a save in one tab cannot remove words typed in another. */
const TAB = crypto.randomUUID();
/** The one copy that all tabs shared before. It is still read. */
export const sharedStorageKey = (id: string) => `${STORAGE_PREFIX}${id}`;
export const storageKey = (id: string) => `${sharedStorageKey(id)}:${TAB}`;

const tabLock = (tab: string) => `longhand:tab:${tab}`;
let marked = false;
/** A tab with unsent text holds a lock for as long as it lives. The browser lets go of it when the tab closes or crashes. */
function markAlive() {
  if (marked) return;
  marked = true;
  void navigator.locks?.request(tabLock(TAB), () => new Promise(() => {}));
}

/**
 * Runs `take` if the tab that wrote this copy is gone, and keeps every other tab off it until `take` is done.
 * shortcut: without Web Locks (plain http) a live tab counts as gone too. Its text can then be sent twice, never lost.
 */
async function ifGone(key: string, take: () => Promise<void> | void): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks) return take();
  const tab = key.slice(key.lastIndexOf(":") + 1);
  await navigator.locks.request(tabLock(tab), { ifAvailable: true }, (lock) => (lock ? take() : undefined));
}

const isTopKey = (key: FieldKey): key is Exclude<SaveKey, "data"> =>
  key === "title" || key === "body" || QUIET_KEYS.includes(key);

function pick(entry: Entry, keys: FieldKey[]): Partial<DraftFields> {
  const top = keys.filter(isTopKey);
  const data = keys.filter((key) => !isTopKey(key)) as (keyof EntryData)[];
  return {
    ...Object.fromEntries(top.map((key) => [key, entry[key]])),
    ...(data.length > 0 && { data: Object.fromEntries(data.map((key) => [key, entry.data[key]])) }),
  };
}

const merge = (entry: Entry, fields: Partial<DraftFields>): Entry => ({
  ...entry,
  ...fields,
  data: { ...entry.data, ...fields.data },
});

export function fieldLabel(kind: EntryKind, key: FieldKey): string {
  if (kind === "character" && key === "title") return "Name";
  if (kind === "character" && key === "body") return "Notes";
  return LABELS[key];
}

/** Why the server would refuse this field, in words for the writer. null when it can be saved. */
export function fieldProblem(entry: Entry, key: FieldKey): string | null {
  const parsed = entryUpdate.safeParse(pick(entry, [key]));
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  const label = fieldLabel(entry.kind, key);
  if (issue.code !== "too_big") return `${label} cannot be saved like this.`;
  const most = issue.maximum.toLocaleString("en");
  if (key === "nodeIds") return `Up to ${most} chapters can be linked. Remove some to save them.`;
  if (key === "tags") {
    if (issue.path.length === 1) return `There is room for ${most} tags. Remove some to save them.`;
    return `A tag can hold ${most} characters. Shorten it to save the tags.`;
  }
  return `${label} can hold ${most} characters. Shorten it to save it.`;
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
function isSaveValue(key: FieldKey, value: unknown): boolean {
  if (key === "pinned") return typeof value === "boolean";
  if (key === "tags" || key === "nodeIds") return Array.isArray(value) && value.every((item) => typeof item === "string");
  // null: the portrait was removed.
  return typeof value === "string" || (key === "portraitAssetId" && value === null);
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

  private readonly deps: DraftDeps;
  private entry: Entry;
  private basedOn: string;
  private info: Pick<SaveInfo, "phase" | "error"> = IDLE;
  private manual = false;
  private problems = new Map<FieldKey, string>();
  private dirty = new Set<FieldKey>();
  private inFlight = new Set<FieldKey>();
  private running: Promise<boolean> | null = null;
  private debounce: unknown = null;
  private firstChange: number | null = null;
  private persistTimer: unknown = null;
  private retry: unknown = null;
  private backoff = RETRY_MIN_MS;
  private disposed = false;
  /** The writer changed something since this was opened. */
  private touched = false;
  /** Where unsent text is kept: this tab's copy, or the one it took over from a tab that is gone. */
  private key: string;
  private letGo: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snapshot: DraftState;

  constructor(id: string, entry: Entry, deps: DraftDeps) {
    this.id = id;
    this.key = storageKey(id);
    this.entry = entry;
    this.basedOn = entry.updatedAt;
    this.deps = deps;
    this.snapshot = this.describe();
  }

  // Arrow properties so React's useSyncExternalStore can hold them without binding.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): DraftState => this.snapshot;

  change<K extends SaveKey>(key: K, value: Entry[K]) {
    const before = this.entry.data;
    this.entry = { ...this.entry, [key]: value } as Entry;
    const data = this.entry.data;
    const changed =
      key === "data"
        ? FIELD_KEYS.filter((field) => !isTopKey(field) && data[field as keyof EntryData] !== before[field as keyof EntryData])
        : [key as FieldKey];
    if (changed.length === 0) return;
    this.touched = true;
    markAlive();
    changed.forEach((field) => this.touch(field));
    this.info = { phase: "unsaved", error: null };
    this.manual = false;
    this.scheduleSave();
    this.persistSoon();
    this.emit();
  }

  private touch(field: FieldKey) {
    this.dirty.add(field);
    this.check(field);
  }

  private check(field: FieldKey) {
    const problem = fieldProblem(this.entry, field);
    if (problem) this.problems.set(field, problem);
    else this.problems.delete(field);
  }

  /** A newer copy read from the server takes the place of this one, unless something here is still unsaved. */
  accept(saved: Entry): Entry {
    if (!this.pending() && saved.updatedAt > this.entry.updatedAt) {
      this.entry = saved;
      this.basedOn = saved.updatedAt;
      this.emit();
    }
    return this.entry;
  }

  /** Saves now. Resolves true when everything typed so far is saved. */
  flush(): Promise<boolean> {
    this.cancelSave();
    return this.save();
  }

  /** The writer asked for this save, so it is reported as theirs, also when there was nothing left to send. */
  saveNow = (): Promise<boolean> => {
    this.manual = true;
    return this.retryNow();
  };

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

  /** Retries now, also what the server refused, and resets the backoff. */
  retryNow(): Promise<boolean> {
    this.deps.clearTimer(this.retry);
    this.retry = null;
    this.backoff = RETRY_MIN_MS;
    [...this.problems.keys()].forEach((field) => this.check(field));
    return this.flush();
  }

  /** Text not yet confirmed by the server, including text being sent right now. */
  unsavedKeys(): FieldKey[] {
    return FIELD_KEYS.filter((key) => this.dirty.has(key) || this.inFlight.has(key));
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

  /** Loads text left in storage by earlier pages and saves it. */
  restore() {
    if (!this.load(this.key)) this.load(sharedStorageKey(this.id));
    void this.takeOver();
  }

  /**
   * Takes over the copies of tabs that are gone, one after the other, oldest first. Each is sent as that tab would
   * have done, with its own basedOn, so the server keeps both texts if the entry has moved on.
   */
  private async takeOver() {
    for (const key of this.othersCopies()) {
      await ifGone(key, () => {
        // Nothing may change under the writer's hands. What is left waits until the entry is opened again.
        if (this.disposed || this.touched || this.unsavedKeys().length > 0 || !this.load(key)) return;
        return new Promise<void>((resolve) => (this.letGo = resolve));
      });
    }
  }

  private othersCopies(): string[] {
    const { storage } = this.deps;
    const basedOn = (key: string) => {
      try {
        return String(JSON.parse(storage?.getItem(key) ?? "").basedOn);
      } catch {
        return "";
      }
    };
    return keysIn(storage)
      .filter((key) => key.startsWith(`${sharedStorageKey(this.id)}:`) && key !== storageKey(this.id))
      .sort((one, other) => basedOn(one).localeCompare(basedOn(other)));
  }

  /** Puts one stored copy into the draft and sends it. False when there is nothing to send. */
  private load(key: string): boolean {
    const storage = this.deps.storage;
    if (!storage) return false;
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      return false;
    }
    if (!raw) return false;
    this.key = key;

    let fields: Record<string, unknown> = {};
    try {
      const stored = JSON.parse(raw) as { fields?: unknown; basedOn?: unknown } | null;
      if (typeof stored?.basedOn === "string") this.basedOn = stored.basedOn;
      if (typeof stored?.fields === "object" && stored.fields !== null) fields = stored.fields as Record<string, unknown>;
    } catch {
      // Unreadable text is dropped below, with the key.
    }
    const data = (typeof fields.data === "object" && fields.data) || {};
    const stored = { ...data, ...fields } as Record<FieldKey, never>;
    const found = FIELD_KEYS.filter((key) => isSaveValue(key, stored[key]));
    if (found.length === 0) {
      this.persist();
      return false;
    }
    // `stored` has the character fields beside the others, so it can stand in for both levels of an entry.
    this.entry = merge(this.entry, pick({ ...this.entry, ...stored, data: stored }, found));
    found.forEach((key) => this.touch(key));
    this.info = { phase: "unsaved", error: null };
    this.emit();
    // After an earlier copy, the run that sent it has to end first.
    void (this.running ? this.running.then(() => this.save()) : this.save());
    return true;
  }

  /** Stops timers. Used when every draft is cleared, for example on sign out. */
  dispose() {
    this.disposed = true;
    this.letGo?.();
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
      if (this.dirty.size === 0 && !this.manual) return Promise.resolve(true);
      // The reset runs in finally, after the promise is stored, so a run that ends at once still clears it.
      this.running = this.run().finally(() => {
        this.running = null;
        if (!this.pending() && this.attached === 0) this.deps.onIdle?.(this);
      });
    }
    return this.running;
  }

  private async run(): Promise<boolean> {
    let oneByOne = false;
    for (;;) {
      const sendable = [...this.dirty].filter((key) => !this.problems.has(key));
      if (sendable.length === 0) break;
      const keys = oneByOne ? sendable.slice(0, 1) : sendable;
      keys.forEach((key) => {
        this.dirty.delete(key);
        this.inFlight.add(key);
      });
      this.info = { phase: "saving", error: null };
      this.emit();
      try {
        const body: DraftPatch = pick(this.entry, keys);
        if (keys.some((key) => !QUIET_KEYS.includes(key))) body.basedOn = this.basedOn;
        const confirmed = await this.deps.patch(this.id, body);
        if (this.disposed) return false;
        keys.forEach((key) => this.inFlight.delete(key));
        // What was just sent stays as typed, because the server trims it, and so does anything typed since.
        this.entry = merge(confirmed, pick(this.entry, [...keys, ...this.dirty]));
        this.basedOn = confirmed.updatedAt;
      } catch (error) {
        if (this.disposed) return false;
        const code = error instanceof ApiError ? error.code : "";
        const bad = code === "invalid" || code === "too_large";
        // Changed while it was being sent: the new text has not been refused yet.
        if (bad && keys.length === 1 && !this.dirty.has(keys[0])) this.problems.set(keys[0], errorMessage(error));
        keys.forEach((key) => {
          this.inFlight.delete(key);
          this.dirty.add(key);
        });
        if (bad) {
          // One field was refused. Sent on their own, the others still get through.
          oneByOne = true;
          continue;
        }
        if (!REFUSED.includes(code)) this.scheduleRetry();
        return this.fail(code === "not_found" ? this.goneMessage() : errorMessage(error));
      }
    }
    this.deps.clearTimer(this.retry);
    this.retry = null;
    this.backoff = RETRY_MIN_MS;
    if (this.dirty.size > 0) return this.fail([...this.problems.values()].join(" "));
    this.info = { phase: "saved", error: null };
    this.persist();
    this.emit();
    return true;
  }

  private fail(error: string): false {
    this.info = { phase: "failed", error };
    this.persist();
    this.emit();
    return false;
  }

  private goneMessage(): string {
    return `This ${this.entry.kind} was deleted. Your text is kept in this browser. Restore it under Deleted in the list, then retry.`;
  }

  private scheduleRetry() {
    this.deps.clearTimer(this.retry);
    this.retry = this.deps.setTimer(() => {
      this.retry = null;
      void this.save();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, RETRY_MAX_MS);
  }

  /** Writes unsaved fields to storage, or removes this draft's own copy when nothing is unsaved. Storage can fail; text stays in memory. */
  private persist() {
    const storage = this.deps.storage;
    if (!storage || this.disposed) return;
    const keys = this.unsavedKeys();
    try {
      if (keys.length === 0) storage.removeItem(this.key);
      else storage.setItem(this.key, JSON.stringify({ fields: pick(this.entry, keys), basedOn: this.basedOn }));
    } catch {
      // Quota or blocked storage. The draft still retries from memory.
    }
    if (keys.length > 0) return;
    this.key = storageKey(this.id);
    this.letGo?.();
    this.letGo = null;
  }

  private describe(): DraftState {
    // A field that is too long fails again until it is changed, so there is nothing to retry.
    const canRetry = this.info.phase === "failed" && [...this.dirty].some((key) => !fieldProblem(this.entry, key));
    return {
      ...this.info,
      entry: this.entry,
      savedAt: this.entry.updatedAt,
      manual: this.manual,
      problems: Object.fromEntries(this.problems),
      onRetry: canRetry ? () => void this.saveNow() : undefined,
    };
  }

  private emit() {
    this.snapshot = this.describe();
    this.listeners.forEach((listener) => listener());
    this.deps.onChange?.(this);
  }
}

// Module-level registry: a draft with unsaved text stays here after its editor unmounts, so reopening the entry finds it.
const drafts = new Map<string, EntryDraft>();
/** Gets the draft that changed, or null when all of them were cleared. */
type RegistryListener = (draft: EntryDraft | null) => void;
const registryListeners = new Set<RegistryListener>();

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function keysIn(storage: DraftDeps["storage"]): string[] {
  if (!storage) return [];
  try {
    return Array.from({ length: storage.length }, (_, at) => storage.key(at) ?? "");
  } catch {
    return [];
  }
}

const storedKeys = () => keysIn(browserStorage()).filter((key) => key.startsWith(STORAGE_PREFIX) || key.startsWith(QUICK_PREFIX));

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
    // A draft can be opened, and its stored text restored, while React draws its editor. Lists hear of it after that.
    onChange: (draft) => {
      // A picture can finish uploading after its entry was closed.
      if (draft.pending() && !drafts.has(draft.id)) drafts.set(draft.id, draft);
      queueMicrotask(() => registryListeners.forEach((listener) => listener(draft)));
    },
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

/** The entry as it is in this browser: with text being typed, or with the newer copy just read from the server. */
export function latestEntry(saved: Entry): Entry {
  return drafts.get(saved.id)?.accept(saved) ?? saved;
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
/** The one copy that all tabs shared before. It is still read. */
export const sharedQuickNoteKey = (projectId: string) => `${QUICK_PREFIX}${projectId}`;
const quickNoteKey = (projectId: string) => `${sharedQuickNoteKey(projectId)}:${TAB}`;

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
  if (text.trim()) {
    markAlive();
    quickNoteMemory.set(projectId, text);
  } else quickNoteMemory.delete(projectId);
  try {
    const storage = browserStorage();
    if (text.trim()) storage?.setItem(quickNoteKey(projectId), text);
    else storage?.removeItem(quickNoteKey(projectId));
  } catch {
    // Quota or blocked storage. Memory keeps the text for this session.
  }
}

/**
 * Adds what closed tabs left in the box to what this tab has in it, and shows it. `busy` is true once the writer types
 * or the box is closed. The rest then stays stored until the box is opened again.
 */
export async function collectQuickNotes(projectId: string, busy: () => boolean, show: (text: string) => void): Promise<void> {
  const storage = browserStorage();
  const own = quickNoteKey(projectId);
  const shared = sharedQuickNoteKey(projectId);
  for (const key of keysIn(storage).filter((name) => name !== own && (name === shared || name.startsWith(`${shared}:`)))) {
    await ifGone(key, () => {
      if (!storage || busy()) return;
      try {
        const text = [loadQuickNote(projectId), storage.getItem(key) ?? ""].filter((part) => part.trim()).join("\n\n");
        // Stored as this tab's own before the other copy goes. If there is no room for both, the other one stays.
        storage.setItem(own, text);
        saveQuickNote(projectId, text);
        storage.removeItem(key);
        show(text);
      } catch {
        // Blocked or full storage. The copy stays for the next time.
      }
    });
  }
}

/** Whether an entry's row should say its text is not saved: the last save failed, or text waits in storage. */
export function entryNeedsAttention(id: string): boolean {
  const draft = drafts.get(id);
  if (draft) return draft.getState().phase === "failed";
  const shared = sharedStorageKey(id);
  return storedKeys().some((key) => key === shared || key.startsWith(`${shared}:`));
}

export function subscribeEntryDrafts(listener: RegistryListener): () => void {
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
  registryListeners.forEach((listener) => listener(null));
}

if (typeof window !== "undefined") {
  const retryFailed = () => {
    for (const draft of drafts.values()) {
      if (draft.getState().phase === "failed") void draft.retryNow();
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
