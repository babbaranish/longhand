import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import { NOBODY } from "@/lib/editor/blank";
import { IDLE, type SaveInfo, type SavePhase } from "@/lib/save-info";
import type { SyncRequest, SyncResponse } from "@/lib/types";
import { localDay } from "@/lib/words";
import { commentsText, plainText } from "./plain-text";
import { SERVER, SyncEngine, type DayReport } from "./sync-engine";
import { TextCounter } from "./text-counter";

export interface DocumentView {
  doc: Y.Doc | null;
  /** Why there is no text yet, or what is wrong with saving it. */
  error: string | null;
  /** For <SaveStatus>. While there is no document, `error` above says why. */
  save: SaveInfo;
  /** Deleted, here or in another window, with its chapter or alone. Its text is still stored. null until the server has said. */
  deleted: boolean | null;
  wordCount: number | null;
  projectWordCount: number | null;
  /** Fetches edits made elsewhere. */
  pull(): Promise<void>;
  /**
   * Resolves when the server has every edit made before the call, rejects if it can't be reached. `manual` is for the
   * save button and shortcut: until the next edit, the text then counts as saved by the writer.
   */
  flush(options?: { manual?: boolean }): Promise<void>;
}

/** A chapter's copy in this browser. It writes every document update by itself. */
export interface LocalCopy {
  /** Transaction origin of the text it loads. */
  origin: unknown;
  loaded: Promise<void>;
  /** Resolves when everything up to now is stored. Rejects from the first failed write on. */
  written(): Promise<void>;
  close(): void;
}

/** Chapters with unconfirmed edits, remembered across crashes. Each window has its own key per chapter. */
export interface Marks {
  all(): Promise<Map<string, number>>;
  set(key: string, edit: number): Promise<void>;
  /** Removes the entries that still hold the given value. */
  clear(entries: [key: string, edit: number][]): Promise<void>;
}

export type ChannelMessage =
  | { type: "hello"; vector: Uint8Array }
  | { type: "update"; update: Uint8Array; confirmed: boolean };

/** Reaches the other windows showing the same chapter. */
export interface Channel {
  post(message: ChannelMessage): void;
  close(): void;
}

/** Everything a session needs from the browser, so that tests can stand in for it. */
export interface Browser {
  openLocal(documentId: string, doc: Y.Doc): LocalCopy;
  openChannel(documentId: string, receive: (message: ChannelMessage) => void): Channel;
  send(documentId: string, request: SyncRequest, closing: boolean): Promise<SyncResponse>;
  marks: Marks;
  localDocumentIds(): Promise<string[]>;
  deleteLocal(documentId: string): Promise<void>;
  isVisible(): boolean;
}

const LOCAL_TIMEOUT = 5_000;
const POLL = 30_000;
/** Long enough for React's double mount and for flicking back to a chapter. */
const LINGER = 1_000;
const STORE_AGAIN = 5_000;

const NOT_STORED =
  "This chapter isn't stored in this browser, and Longhand can't reach the server. It will open when the connection is back.";
const SERVER_ONLY =
  "This browser can't keep a copy of this chapter, so your text is only being saved on the server. Free up disk space or leave private browsing, then reload the page if this message stays.";
const KEPT =
  "Longhand can't reach the server. Your words are kept in this browser and will be sent when the connection is back.";
const NOTHING_UNSENT = "Longhand can't reach the server. You can keep writing, your words are kept in this browser.";
const ONLY_HERE = "Your latest changes are only in this tab, so keep it open.";
const UNREADABLE =
  "This browser could not read one of its chapter copies, so all of them were kept. Reload the page and try again.";
const UNCONFIRMED =
  "Some of your text has not reached the server, so the copies in this browser were kept. Check the connection and try again.";

/** A chapter that this browser holds and the server does not have at all. */
export interface OnlyCopy {
  /** The draft's id. */
  nodeId: string;
  text: string;
}

export class OnlyCopyError extends Error {
  constructor(readonly chapters: number) {
    super(
      `${chapters} ${chapters === 1 ? "chapter exists" : "chapters exist"} only in this browser. Download the text before you sign out.`,
    );
    this.name = "OnlyCopyError";
  }
}

const OTHER_WINDOW = Symbol("other window");

/** Marks are keyed by draft and window. */
const draftOf = (key: string) => key.split(" ")[0];

/** Before the chapter is opened, and while rendering on the server. */
export const LOADING: DocumentView = {
  doc: null,
  error: null,
  save: { ...IDLE, phase: "loading" },
  deleted: null,
  wordCount: null,
  projectWordCount: null,
  // Opening fetches the newest text anyway.
  pull: async () => {},
  flush: async () => {
    throw new Error("This chapter is still opening. Try again in a moment.");
  },
};

const same = <T extends object>(a: T, b: T) => (Object.keys(a) as (keyof T)[]).every((field) => a[field] === b[field]);

/** One open chapter: its document, its copy in this browser and its line to the server. */
class Session {
  users = 0;
  /** How many of the users show it on the page. */
  shown = 0;
  /** The book it belongs to, once that is known. */
  projectId: string | null = null;
  view: DocumentView;
  /** The local copy was read in full. */
  loaded = false;
  readonly opened: Promise<void>;

  private readonly doc = new Y.Doc();
  private readonly engine: SyncEngine;
  private readonly counter = new TextCounter(this.doc);
  private readonly channel: Channel;
  private readonly key: string;
  private local: LocalCopy | null = null;
  private localSettled = false;
  private broken = false;
  private ready = false;
  private closed = false;
  private wordsAtStart = 0;
  /** The writer asked for a save and has not written since. */
  private manual = false;
  private retrying = false;

  private edits = 0;
  private storedEdits = 0;
  private storing = false;
  private storeTimer: ReturnType<typeof setTimeout> | undefined;
  private marks: [string, number][] = [];
  private listeners = new Set<() => void>();

  constructor(
    private readonly documentId: string,
    private readonly browser: Browser,
    private readonly onChange: () => void,
    private readonly onSaved: () => void,
    private readonly onCounts: () => void,
  ) {
    this.view = {
      ...LOADING,
      pull: () => this.opened.then(() => this.engine.pull()),
      flush: (options) => {
        if (options?.manual) {
          this.manual = true;
          this.refresh();
        }
        return this.opened.then(() => this.engine.flush());
      },
    };
    this.key = `${documentId} ${this.doc.clientID}`;
    // Both listen before the local copy does: if storing throws, the edit must already be counted.
    this.engine = new SyncEngine(this.doc, (request, closing) => browser.send(documentId, request, closing));
    this.doc.on("update", this.onUpdate);
    this.engine.subscribe(this.refresh);
    this.channel = browser.openChannel(documentId, this.receive);
    this.opened = this.open();
  }

  /** Text typed here, or left by an earlier session, that the server has not confirmed. */
  get unconfirmed() {
    return this.engine.dirty && this.marks.length > 0;
  }

  /** Text that would be gone if the page closed now. */
  get atRisk() {
    return this.engine.dirty && this.storedEdits < this.edits;
  }

  get idle() {
    return this.users === 0 && this.localSettled && !this.unconfirmed;
  }

  get report() {
    return this.engine.report;
  }

  get stats() {
    return this.ready ? this.counter.stats : null;
  }

  /** Before the server's first answer, words are measured against the text as it was opened. */
  get unsavedWords() {
    return this.ready ? this.counter.stats.words - (this.engine.wordCount ?? this.wordsAtStart) : 0;
  }

  get text() {
    return plainText(this.doc) + commentsText(this.doc);
  }

  /** Somebody wrote what is loaded here. The blank paragraph every chapter starts with is from nobody. */
  private get written() {
    return [...this.doc.store.clients.keys()].some((client) => client !== NOBODY);
  }

  /** Nothing was ever written here, which is not the same as text that was deleted again. */
  get empty() {
    return !this.written && this.doc.store.pendingStructs === null && this.marks.length === 0;
  }

  /** The writer has chosen to let go of the text the server won't take. */
  forget() {
    this.marks = [];
    this.refresh();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  wake() {
    this.engine.wake();
  }

  poll() {
    if (this.users > 0) this.view.pull().catch(() => {});
  }

  hide() {
    this.engine.sendBeforeClosing();
  }

  close() {
    this.closed = true;
    clearTimeout(this.storeTimer);
    this.engine.destroy();
    this.channel.close();
    this.local?.close();
    this.counter.destroy();
    this.doc.destroy();
  }

  private async open() {
    // Read before the text, so that a mark cleared later never stands for text we did not load.
    const all = await this.browser.marks.all().catch(() => new Map<string, number>());
    const left = [...all].filter(([key]) => draftOf(key) === this.documentId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.local = this.browser.openLocal(this.documentId, this.doc);
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The local copy did not open.")), LOCAL_TIMEOUT);
      });
      await Promise.race([this.local.loaded, late]);
      this.loaded = true;
      this.marks.push(...left);
    } catch {
      // The marks stay as they are: they stand for text that could not be read.
      this.broken = true;
    } finally {
      clearTimeout(timer);
    }
    this.localSettled = true;
    this.wordsAtStart = this.counter.stats.words;
    this.channel.post({ type: "hello", vector: Y.encodeStateVector(this.doc) });
    this.engine.start();
    this.refresh();
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    this.onCounts();
    const isLocalCopy = this.local !== null && origin === this.local.origin;
    if (origin !== OTHER_WINDOW && !isLocalCopy) {
      this.channel.post({ type: "update", update, confirmed: origin === SERVER });
    }
    if (origin === SERVER || isLocalCopy) return;

    this.edits++;
    this.manual = false;
    const first = this.marks.length === 0;
    this.marks = [...this.marks.filter(([key]) => key !== this.key), [this.key, this.edits]];
    if (first) this.refresh();
    if (!this.storing) this.store();
  };

  /** For the button next to "Save failed". The wait that follows a failure is skipped. */
  private retry = () => {
    this.retrying = true;
    this.manual = true;
    this.refresh();
    (this.engine.dirty ? this.engine.flush() : this.engine.pull())
      .catch(() => {})
      .finally(() => {
        this.retrying = false;
        this.refresh();
      });
  };

  /**
   * Waits until the newest edit is stored. One at a time, because asking after every letter would itself hold the
   * writes up. While storing fails, it tries again every few seconds.
   */
  private store = () => {
    this.storing = true;
    const edit = this.edits;
    // Also puts this after the local copy's own listener, which hears of an update later than we do.
    const stored = this.opened.then(() => this.local?.written());
    Promise.all([this.browser.marks.set(this.key, edit), stored]).then(
      () => {
        this.storing = false;
        if (this.loaded) this.storedEdits = edit;
        if (edit !== this.edits) return this.closed || this.store();
        if (!this.broken || !this.loaded) return;
        this.broken = false;
        this.refresh();
      },
      () => {
        this.storageFailed();
        if (!this.closed) this.storeTimer = setTimeout(this.store, STORE_AGAIN);
      },
    );
  };

  private receive = (message: ChannelMessage) => {
    if (this.closed) return;
    if (message.type === "hello") {
      const update = Y.encodeStateAsUpdate(this.doc, message.vector);
      this.channel.post({ type: "update", update, confirmed: false });
    } else if (message.confirmed) {
      // With something unsent here, the answer to our own next request brings it.
      if (!this.engine.dirty) this.engine.applyServerUpdate(message.update);
    } else if (!this.engine.wouldEraseUnsent(message.update)) {
      Y.applyUpdate(this.doc, message.update, OTHER_WINDOW);
    }
  };

  private storageFailed = () => {
    if (this.broken) return;
    this.broken = true;
    this.refresh();
  };

  private refresh = () => {
    if (this.closed) return;
    if (!this.engine.dirty && this.marks.length > 0) {
      this.browser.marks.clear(this.marks).catch(this.storageFailed);
      this.marks = [];
      this.onSaved();
    }
    // Without the server, an empty page could be one that was written elsewhere. Text that still waits for an earlier part
    // (pendingStructs) can't be shown, so it does not count here.
    this.ready ||= this.localSettled && (this.written || this.engine.answered);
    const save = this.describeSave();
    const next = { ...this.view, ...this.describe(), save: same(save, this.view.save) ? this.view.save : save };
    if (!same(next, this.view)) {
      this.view = next;
      this.listeners.forEach((listener) => listener());
    }
    this.onCounts();
    this.onChange();
  };

  private describeSave(): SaveInfo {
    const { engine, broken } = this;
    const phase = this.phase();
    const info = { phase, savedAt: engine.savedAt, manual: phase === "saved" && this.manual, onRetry: this.retry };
    if (phase === "failed") {
      const error = broken && engine.dirty ? `${ONLY_HERE} ${engine.error}` : engine.code === "offline" ? KEPT : engine.error;
      return { ...info, error, warning: null };
    }
    let warning = broken ? SERVER_ONLY : null;
    if (engine.error && !this.retrying) {
      if (!this.ready) warning = engine.code === "offline" ? NOT_STORED : engine.error;
      else if (!broken) warning = engine.code === "unauthorized" ? engine.error : NOTHING_UNSENT;
    }
    return { ...info, error: null, warning };
  }

  private phase(): SavePhase {
    const { engine } = this;
    // The engine also sends what it finds on opening. That is not the writer's doing, unless a mark was left.
    const unsent = engine.dirty && (engine.answered || this.marks.length > 0);
    if (engine.error && (unsent || engine.refused)) return this.retrying ? "saving" : "failed";
    if (!this.ready || (!engine.answered && !unsent)) return "loading";
    if (!unsent) return "saved";
    return engine.sending ? "saving" : "unsaved";
  }

  private describe(): Omit<DocumentView, "save" | "pull" | "flush"> {
    const { code, error, deleted, wordCount, projectWordCount } = this.engine;
    const counts = { deleted, wordCount, projectWordCount };
    if (!this.ready) {
      return { doc: null, error: error && code === "offline" ? NOT_STORED : error, ...counts };
    }
    if (!this.broken) return { doc: this.doc, error, ...counts };
    return {
      doc: this.doc,
      error: error && this.engine.dirty ? `${ONLY_HERE} ${error}` : SERVER_ONLY,
      ...counts,
    };
  }
}

/** All chapters open in this window. A chapter with unconfirmed text stays here after its page is left. */
export class Sessions {
  private readonly live = new Map<string, Session>();
  private readonly saveListeners = new Set<() => void>();
  private untold = false;
  private readonly countListeners = new Set<() => void>();
  /** The books on the page that ask for today's words, newest last. */
  private readonly projects: string[] = [];
  /** The newest answer about today for each book, and under null the one for all books. */
  private readonly days = new Map<string | null, DayReport>();

  constructor(private readonly browser: Browser) {
    setInterval(() => {
      if (this.browser.isVisible()) this.live.forEach((session) => session.poll());
    }, POLL);
  }

  view(documentId: string): DocumentView {
    return this.live.get(documentId)?.view ?? LOADING;
  }

  /** Returns the function that leaves the chapter. */
  open(documentId: string, onChange: () => void): () => void {
    const { session, leave } = this.enter(documentId);
    const unsubscribe = session.subscribe(onChange);
    session.shown++;
    this.countsChanged();
    return () => {
      unsubscribe();
      session.shown--;
      leave();
    };
  }

  stats(documentId: string) {
    return this.live.get(documentId)?.stats ?? null;
  }

  unsavedWords(documentId: string) {
    return this.live.get(documentId)?.unsavedWords ?? 0;
  }

  /** Today's words in one book, or in all for null, as far as the server has said and with what it does not have yet. */
  today(projectId: string | null): number | null {
    const heard = this.days.get(projectId);
    if (!heard) return null;
    const day = localDay();
    let words = heard.day !== day ? 0 : projectId === null ? heard.all : heard.project;
    const unsaved = new Map<string | null, number>();
    for (const { projectId: book, unsavedWords } of this.live.values()) {
      if (projectId === null || book === projectId) unsaved.set(book, (unsaved.get(book) ?? 0) + unsavedWords);
    }
    for (const [book, change] of unsaved) {
      // As on the server: deleting takes a book's own words of today away again, and no more than those.
      const own = book === null ? undefined : this.days.get(book);
      words += Math.max(change, own?.day === day ? -own.project : 0);
    }
    return words;
  }

  /** What the writing stats said, asked for at `askedAt`. They also know of deleted chapters, which no save tells. */
  hearToday(projectId: string, today: Pick<DayReport, "day" | "project" | "all">, askedAt: number) {
    const report = { ...today, askedAt, heardAt: Date.now(), savedAt: "" };
    this.hear(null, report);
    this.hear(projectId, report);
    this.countListeners.forEach((listener) => listener());
  }

  /**
   * Calls back whenever a number above may have changed, which is on every key. A draft does not say which book it is
   * from, so those on the page while `projectId` is asked about are taken as that book's.
   */
  onCounts(listener: () => void, projectId: string | null = null): () => void {
    // Wrapped, so that one listener may be passed twice.
    const call = () => listener();
    this.countListeners.add(call);
    if (projectId !== null) {
      this.projects.push(projectId);
      this.countsChanged();
    }
    return () => {
      this.countListeners.delete(call);
      if (projectId !== null) this.projects.splice(this.projects.lastIndexOf(projectId), 1);
    };
  }

  private countsChanged = () => {
    const project = this.projects.at(-1) ?? null;
    for (const session of this.live.values()) {
      if (session.shown > 0) session.projectId ??= project;
      if (!session.report) continue;
      this.hear(null, session.report);
      if (session.projectId !== null) this.hear(session.projectId, session.report);
    }
    this.countListeners.forEach((listener) => listener());
  };

  private hear(projectId: string | null, report: DayReport) {
    const last = this.days.get(projectId);
    if (last && report.heardAt < last.heardAt) return;
    // Two answers were under way at once: the one that knows the later save is right.
    if (last && report.askedAt < last.heardAt && report.savedAt < last.savedAt) return;
    this.days.set(projectId, report);
  }

  /** The page has focus or is visible again, or the network is back. */
  wake() {
    this.live.forEach((session) => session.wake());
  }

  hide() {
    this.live.forEach((session) => session.hide());
  }

  /** How saving goes for the other drafts that have text the server does not. `onCounts` tells of changes. */
  unsent(besides: string | null): SaveInfo[] {
    const others = [...this.live].filter(([id, { view }]) => id !== besides && ["unsaved", "saving", "failed"].includes(view.save.phase));
    return others.map(([, { view }]) => view.save);
  }

  atRisk() {
    return [...this.live.values()].some((session) => session.atRisk);
  }

  async hasUnsaved() {
    return this.unsavedBesides(new Set());
  }

  /** Chapters the server does not have. Rejects when that can't be established for every chapter. */
  async onlyCopies(): Promise<OnlyCopy[]> {
    return this.withOnlyCopies(async (only) => [...only].map(([nodeId, { text }]) => ({ nodeId, text })));
  }

  /** Deletes a chapter the server does not have only if `discard` holds it with the text it has now. */
  async clearLocal(discard: OnlyCopy[] = []) {
    await this.withOnlyCopies(async (only, documentIds) => {
      if (await this.unsavedBesides(new Set(only.keys()))) throw new Error(UNCONFIRMED);
      const marks = await this.browser.marks.all();
      // Compared last, with nothing to wait for before the deletion starts.
      const given = new Map(discard.map(({ nodeId, text }) => [nodeId, text]));
      const kept = [...only].filter(([documentId, session]) => given.get(documentId) !== session.text);
      if (kept.length > 0) throw new OnlyCopyError(kept.length);
      only.forEach((session) => session.forget());
      await Promise.all(documentIds.map((documentId) => this.browser.deleteLocal(documentId)));
      await this.browser.marks.clear([...marks].filter(([key]) => only.has(draftOf(key))));
    });
  }

  /**
   * Calls back whenever a chapter's text has reached the server. Also at once, if that happened while nobody was
   * listening: a page that was being fetched at the time may not count it. Returns the function that stops it.
   */
  onTextSaved(listener: () => void): () => void {
    this.saveListeners.add(listener);
    if (this.untold) {
      this.untold = false;
      listener();
    }
    return () => void this.saveListeners.delete(listener);
  }

  private textSaved = () => {
    this.untold = this.saveListeners.size === 0;
    this.saveListeners.forEach((listener) => listener());
  };

  async syncLeftovers() {
    const marks = await this.browser.marks.all().catch(() => new Map<string, number>());
    for (const documentId of new Set([...marks.keys()].map(draftOf))) {
      const { leave } = this.enter(documentId);
      // After a failure the session keeps trying by itself.
      await this.view(documentId)
        .flush()
        .catch(() => {});
      leave();
    }
  }

  /**
   * Sends every copy once more, marked or not: the server may have been restored from a backup, or a crash may have
   * kept a mark from being written. The chapters it turns out not to have stay open while `act` runs.
   */
  private async withOnlyCopies<T>(act: (only: Map<string, Session>, documentIds: string[]) => Promise<T>): Promise<T> {
    const marked = [...(await this.browser.marks.all()).keys()].map(draftOf);
    const documentIds = [...new Set([...(await this.browser.localDocumentIds()), ...marked])];
    const only = new Map<string, Session>();
    const leaves: (() => void)[] = [];
    try {
      for (const documentId of documentIds) {
        const { session, leave } = this.enter(documentId);
        try {
          await session.opened;
          if (!session.loaded) throw new Error(UNREADABLE);
          // The pull asks even about a chapter that was confirmed earlier in this session.
          await session.view.pull();
          await session.view.flush();
        } catch (error) {
          if (!session.loaded) throw error;
          if (!(error instanceof ApiError && error.code === "not_found")) throw new Error(UNCONFIRMED);
          if (!session.empty) {
            only.set(documentId, session);
            leaves.push(this.enter(documentId).leave);
          }
        } finally {
          leave();
        }
      }
      return await act(only, documentIds);
    } finally {
      leaves.forEach((leave) => leave());
    }
  }

  private async unsavedBesides(documentIds: Set<string>) {
    if ([...this.live].some(([documentId, session]) => session.unconfirmed && !documentIds.has(documentId))) return true;
    try {
      return [...(await this.browser.marks.all()).keys()].some((key) => !documentIds.has(draftOf(key)));
    } catch {
      return true;
    }
  }

  private enter(documentId: string) {
    const session = this.session(documentId);
    session.users++;
    const leave = () => {
      session.users--;
      this.closeSoon(documentId, session);
    };
    return { session, leave };
  }

  private session(documentId: string) {
    let session = this.live.get(documentId);
    if (!session) {
      const made: Session = new Session(
        documentId,
        this.browser,
        () => this.closeSoon(documentId, made),
        this.textSaved,
        this.countsChanged,
      );
      session = made;
      this.live.set(documentId, session);
    }
    return session;
  }

  private closeSoon(documentId: string, session: Session) {
    if (!session.idle) return;
    setTimeout(() => {
      if (!session.idle || this.live.get(documentId) !== session) return;
      this.live.delete(documentId);
      session.close();
      this.countsChanged();
    }, LINGER);
  }
}
