import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import type { SyncRequest, SyncResponse } from "@/lib/types";
import { commentsText, plainText } from "./plain-text";
import { SERVER, SyncEngine } from "./sync-engine";

export type SaveState = "loading" | "saved" | "saving" | "offline" | "error";

export interface DocumentView {
  doc: Y.Doc | null;
  saveState: SaveState;
  error: string | null;
  wordCount: number | null;
  projectWordCount: number | null;
  /** Fetches edits made elsewhere. */
  pull(): Promise<void>;
  /** Resolves when the server has every edit made before the call, rejects if it can't be reached. */
  flush(): Promise<void>;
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
  openLocal(nodeId: string, doc: Y.Doc): LocalCopy;
  openChannel(nodeId: string, receive: (message: ChannelMessage) => void): Channel;
  send(nodeId: string, request: SyncRequest, closing: boolean): Promise<SyncResponse>;
  marks: Marks;
  localNodeIds(): Promise<string[]>;
  deleteLocal(nodeId: string): Promise<void>;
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
const ONLY_HERE = "Your latest changes are only in this tab, so keep it open.";
const UNREADABLE =
  "This browser could not read one of its chapter copies, so all of them were kept. Reload the page and try again.";
const UNCONFIRMED =
  "Some of your text has not reached the server, so the copies in this browser were kept. Check the connection and try again.";

/** A chapter that this browser holds and the server does not have at all. */
export interface OnlyCopy {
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

/** Marks are keyed by chapter and window. */
const nodeOf = (key: string) => key.split(" ")[0];

/** Before the chapter is opened, and while rendering on the server. */
export const LOADING: DocumentView = {
  doc: null,
  saveState: "loading",
  error: null,
  wordCount: null,
  projectWordCount: null,
  // Opening fetches the newest text anyway.
  pull: async () => {},
  flush: async () => {
    throw new Error("This chapter is still opening. Try again in a moment.");
  },
};

/** One open chapter: its document, its copy in this browser and its line to the server. */
class Session {
  users = 0;
  view: DocumentView;
  /** The local copy was read in full. */
  loaded = false;
  readonly opened: Promise<void>;

  private readonly doc = new Y.Doc();
  private readonly engine: SyncEngine;
  private readonly channel: Channel;
  private readonly key: string;
  private local: LocalCopy | null = null;
  private localSettled = false;
  private broken = false;
  private ready = false;
  private closed = false;

  private edits = 0;
  private storedEdits = 0;
  private storing = false;
  private storeTimer: ReturnType<typeof setTimeout> | undefined;
  private marks: [string, number][] = [];
  private listeners = new Set<() => void>();

  constructor(
    private readonly nodeId: string,
    private readonly browser: Browser,
    private readonly onChange: () => void,
    private readonly onSaved: () => void,
  ) {
    this.view = {
      ...LOADING,
      pull: () => this.opened.then(() => this.engine.pull()),
      flush: () => this.opened.then(() => this.engine.flush()),
    };
    this.key = `${nodeId} ${this.doc.clientID}`;
    // Both listen before the local copy does: if storing throws, the edit must already be counted.
    this.engine = new SyncEngine(this.doc, (request, closing) => browser.send(nodeId, request, closing));
    this.doc.on("update", this.onUpdate);
    this.engine.subscribe(this.refresh);
    this.channel = browser.openChannel(nodeId, this.receive);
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

  get text() {
    return plainText(this.doc) + commentsText(this.doc);
  }

  /** Nothing was ever written here, which is not the same as text that was deleted again. */
  get empty() {
    const hasText = Y.encodeStateVector(this.doc).length > 1 || this.doc.store.pendingStructs !== null;
    return !hasText && this.marks.length === 0;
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
    this.doc.destroy();
  }

  private async open() {
    // Read before the text, so that a mark cleared later never stands for text we did not load.
    const all = await this.browser.marks.all().catch(() => new Map<string, number>());
    const left = [...all].filter(([key]) => nodeOf(key) === this.nodeId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.local = this.browser.openLocal(this.nodeId, this.doc);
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
    this.channel.post({ type: "hello", vector: Y.encodeStateVector(this.doc) });
    this.engine.start();
    this.refresh();
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    const isLocalCopy = this.local !== null && origin === this.local.origin;
    if (origin !== OTHER_WINDOW && !isLocalCopy) {
      this.channel.post({ type: "update", update, confirmed: origin === SERVER });
    }
    if (origin === SERVER || isLocalCopy) return;

    this.edits++;
    this.marks = [...this.marks.filter(([key]) => key !== this.key), [this.key, this.edits]];
    if (!this.storing) this.store();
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
    const hasText = Y.encodeStateVector(this.doc).length > 1;
    this.ready ||= this.localSettled && (hasText || this.engine.answered);
    const next = { ...this.view, ...this.describe() };
    if ((Object.keys(next) as (keyof DocumentView)[]).some((field) => next[field] !== this.view[field])) {
      this.view = next;
      this.listeners.forEach((listener) => listener());
    }
    this.onChange();
  };

  private describe(): Omit<DocumentView, "pull" | "flush"> {
    const { saveState, error, wordCount, projectWordCount } = this.engine;
    const counts = { wordCount, projectWordCount };
    if (!this.ready) {
      if (!error) return { doc: null, saveState: "loading", error: null, ...counts };
      return { doc: null, saveState, error: saveState === "offline" ? NOT_STORED : error, ...counts };
    }
    if (!this.broken) return { doc: this.doc, saveState, error, ...counts };
    return {
      doc: this.doc,
      saveState: "error",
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

  constructor(private readonly browser: Browser) {
    setInterval(() => {
      if (this.browser.isVisible()) this.live.forEach((session) => session.poll());
    }, POLL);
  }

  view(nodeId: string): DocumentView {
    return this.live.get(nodeId)?.view ?? LOADING;
  }

  /** Returns the function that leaves the chapter. */
  open(nodeId: string, onChange: () => void): () => void {
    const session = this.session(nodeId);
    const unsubscribe = session.subscribe(onChange);
    session.users++;
    return () => {
      unsubscribe();
      session.users--;
      this.closeSoon(nodeId, session);
    };
  }

  /** The page has focus or is visible again, or the network is back. */
  wake() {
    this.live.forEach((session) => session.wake());
  }

  hide() {
    this.live.forEach((session) => session.hide());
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
    await this.withOnlyCopies(async (only, nodeIds) => {
      if (await this.unsavedBesides(new Set(only.keys()))) throw new Error(UNCONFIRMED);
      const marks = await this.browser.marks.all();
      // Compared last, with nothing to wait for before the deletion starts.
      const given = new Map(discard.map(({ nodeId, text }) => [nodeId, text]));
      const kept = [...only].filter(([nodeId, session]) => given.get(nodeId) !== session.text);
      if (kept.length > 0) throw new OnlyCopyError(kept.length);
      only.forEach((session) => session.forget());
      await Promise.all(nodeIds.map((nodeId) => this.browser.deleteLocal(nodeId)));
      await this.browser.marks.clear([...marks].filter(([key]) => only.has(nodeOf(key))));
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
    for (const nodeId of new Set([...marks.keys()].map(nodeOf))) {
      const { leave } = this.enter(nodeId);
      // After a failure the session keeps trying by itself.
      await this.view(nodeId)
        .flush()
        .catch(() => {});
      leave();
    }
  }

  /**
   * Sends every copy once more, marked or not: the server may have been restored from a backup, or a crash may have
   * kept a mark from being written. The chapters it turns out not to have stay open while `act` runs.
   */
  private async withOnlyCopies<T>(act: (only: Map<string, Session>, nodeIds: string[]) => Promise<T>): Promise<T> {
    const marked = [...(await this.browser.marks.all()).keys()].map(nodeOf);
    const nodeIds = [...new Set([...(await this.browser.localNodeIds()), ...marked])];
    const only = new Map<string, Session>();
    const leaves: (() => void)[] = [];
    try {
      for (const nodeId of nodeIds) {
        const { session, leave } = this.enter(nodeId);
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
            only.set(nodeId, session);
            leaves.push(this.enter(nodeId).leave);
          }
        } finally {
          leave();
        }
      }
      return await act(only, nodeIds);
    } finally {
      leaves.forEach((leave) => leave());
    }
  }

  private async unsavedBesides(nodeIds: Set<string>) {
    if ([...this.live].some(([nodeId, session]) => session.unconfirmed && !nodeIds.has(nodeId))) return true;
    try {
      return [...(await this.browser.marks.all()).keys()].some((key) => !nodeIds.has(nodeOf(key)));
    } catch {
      return true;
    }
  }

  private enter(nodeId: string) {
    const leave = this.open(nodeId, () => {});
    return { session: this.session(nodeId), leave };
  }

  private session(nodeId: string) {
    let session = this.live.get(nodeId);
    if (!session) {
      const made: Session = new Session(
        nodeId,
        this.browser,
        () => this.closeSoon(nodeId, made),
        this.textSaved,
      );
      session = made;
      this.live.set(nodeId, session);
    }
    return session;
  }

  private closeSoon(nodeId: string, session: Session) {
    if (!session.idle) return;
    setTimeout(() => {
      if (!session.idle || this.live.get(nodeId) !== session) return;
      this.live.delete(nodeId);
      session.close();
    }, LINGER);
  }
}
