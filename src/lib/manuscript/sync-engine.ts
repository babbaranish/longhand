import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import { fromBase64, toBase64 } from "@/lib/base64";
import type { SyncRequest, SyncResponse } from "@/lib/types";
import { localDay } from "@/lib/words";

/** Transaction origin of everything the server already has. All other updates count as unconfirmed. */
export const SERVER = Symbol("server");

const PAUSE = 800;
const LONGEST_WAIT = 5_000;
const RETRY_ON_EDIT = 5_000;
const FIRST_RETRY = 1_000;
const LAST_RETRY = 30_000;
const TIMEOUT = 30_000;
/** Slowest upload we sit out, in characters per millisecond, so that a big chapter on a poor line still arrives. */
const SLOWEST = 50;
/** How often in a row the server may ask for the whole chapter before we stop believing it helps. */
const MOST_RESENDS = 3;

/** Trying again unchanged cannot help with these, so nothing retries them on a timer. */
const REFUSED_TEXT = new Set<string>(["too_large", "invalid"]);
const REFUSED_CHAPTER = new Set<string>(["not_found", "forbidden"]);

const MESSAGES: Record<string, string> = {
  offline: "Longhand can't reach the server. Your text will be sent when the connection is back.",
  unauthorized: "You're signed out. Sign in again in another tab, and your text will be saved from here.",
  too_large: "This chapter is too large to save. Move part of it into a new chapter. Until then, changes made elsewhere won't show here.",
  invalid: "The server could not read this chapter's latest changes, and changes made elsewhere won't show here. Reload the page to try again.",
  not_found: "The server doesn't have this chapter. Its text is only in this browser, so copy it somewhere safe.",
};
const FALLBACK = "The server could not save your latest changes. Longhand will keep trying.";

interface Attempt {
  request: SyncRequest;
  edits: number;
  vector: Uint8Array;
  hasEdits: boolean;
  /** Carries the whole chapter. */
  whole: boolean;
}

const parentOf = (item: Y.Item) => (item.parent as Y.AbstractType<unknown>)._item;

/** What the server said about the day's words, with what is needed to tell which of two answers is newer. */
export interface DayReport {
  day: string;
  project: number;
  all: number;
  savedAt: string;
  askedAt: number;
  heardAt: number;
}

/** `closing` asks for delivery even if the page goes away. */
export type Transport = (request: SyncRequest, closing: boolean) => Promise<SyncResponse>;

/** Keeps one chapter's document in step with the server. */
export class SyncEngine {
  wordCount: number | null = null;
  projectWordCount: number | null = null;
  /** ISO time the server last stored this text. */
  savedAt: string | null = null;
  report: DayReport | null = null;
  /** The draft or its chapter was deleted. The server still stores the text. null until it has answered. */
  deleted: boolean | null = null;
  /** An answer from the server has been taken in, so the document holds its text. */
  answered = false;
  private answers = 0;

  // Counted rather than compared, because a deletion leaves the state vector as it was.
  // Starts at 1: until the first answer, anything in the document might be unknown to the server.
  private edits = 1;
  private confirmedEdits = 0;
  // Kept in memory only. Each engine's first sync sends the whole chapter, because the server may have been
  // restored from a backup since the last session.
  private confirmed: Uint8Array | undefined;
  private revision = 0;

  private running = false;
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstEditAt: number | null = null;
  private lastEditAt = 0;
  private lastTryAt = 0;
  private failure: { code: string; retryAt: number } | null = null;
  private failures = 0;
  private resends = 0;
  private closingEdits = 0;
  private uploads = 0;
  private listeners = new Set<() => void>();

  constructor(
    private readonly doc: Y.Doc,
    private readonly transport: Transport,
  ) {
    doc.on("update", this.onUpdate);
  }

  /** Some edit is not confirmed by the server yet. */
  get dirty() {
    return this.edits !== this.confirmedEdits;
  }

  /** A request that carries text is under way. */
  get sending() {
    return this.uploads > 0;
  }

  /** Trying again by itself won't help: the server does not take this text, or no longer has the chapter. */
  get refused() {
    return this.failure?.retryAt === Infinity;
  }

  get code() {
    return this.failure?.code ?? null;
  }

  get saveState(): "saved" | "saving" | "offline" | "error" {
    if (this.failure) return this.failure.code === "offline" ? "offline" : "error";
    return this.dirty ? "saving" : "saved";
  }

  get error() {
    return this.failure && (MESSAGES[this.failure.code] ?? FALLBACK);
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Call once the local copy is in the document, so that the first request carries it. */
  start() {
    this.running = true;
    this.request().catch(() => {});
  }

  /** Resolves when every edit made before the call is confirmed. */
  async flush() {
    const target = this.edits;
    while (this.confirmedEdits < target) {
      if (!this.running) throw new Error("This chapter is closed, so its text can't be saved from here.");
      await (this.inFlight ? this.inFlight.catch(() => {}) : this.request());
    }
  }

  /**
   * Fetches edits from other devices with a request made after the call. When something is typed meanwhile, the
   * answer has to wait, and this does too: the typing is sent as usual, and that request brings a new answer.
   */
  async pull() {
    while (this.inFlight) await this.inFlight.catch(() => {});
    if (this.running && !this.textRefused) {
      const before = this.answers;
      // After a refusal, only ask whether the chapter is back.
      await this.request(!this.refused);
      while (this.running && this.answers === before && !this.failure) await this.nextChange();
    }
    if (this.running && this.failure) throw new ApiError(this.failure.code as ApiError["code"], this.error ?? FALLBACK);
  }

  /** The page has focus again or the network is back. */
  wake() {
    if (this.running && !this.inFlight) this.request().catch(() => {});
  }

  /** Does not wait for a running request, which may die with the page. A repeat is harmless. */
  sendBeforeClosing() {
    if (!this.running || !this.dirty || this.refused || this.closingEdits === this.edits) return;
    const attempt = this.attempt(true);
    this.closingEdits = attempt.edits;
    this.deliver(attempt, true).catch(() => {
      this.closingEdits = 0;
      this.changed();
    });
  }

  destroy() {
    this.running = false;
    clearTimeout(this.timer);
    this.doc.off("update", this.onUpdate);
    this.changed();
    this.listeners.clear();
  }

  /** Applies text that the server is known to have. */
  applyServerUpdate(update: Uint8Array) {
    const heldBack = this.doc.store.pendingStructs ?? this.doc.store.pendingDs;
    Y.applyUpdate(this.doc, update, SERVER);
    // Text that was waiting for a missing piece has now joined, and the server may not have it.
    if (heldBack && !this.doc.store.pendingStructs && !this.doc.store.pendingDs) this.edited();
  }

  /**
   * Whether an update from another window removes the surroundings of words it does not know and the server does not
   * have. Yjs would drop those words here, and the next request would carry only a gap where they were.
   */
  wouldEraseUnsent(update: Uint8Array): boolean {
    if (!this.dirty) return false;
    const { ds } = Y.decodeUpdate(update);
    if (ds.clients.size === 0) return false;
    const known = this.confirmed ? Y.decodeStateVector(this.confirmed) : new Map<number, number>();
    for (const [client, structs] of this.doc.store.clients) {
      const sent = known.get(client) ?? 0;
      for (let i = structs.length - 1; i >= 0 && structs[i].id.clock + structs[i].length > sent; i--) {
        const item = structs[i];
        if (!(item instanceof Y.Item) || item.deleted) continue;
        // Listed itself: the writer saw these words in the other window and removed them.
        if (Y.isDeleted(ds, Y.createID(client, item.id.clock + item.length - 1))) continue;
        for (let around = parentOf(item); around; around = parentOf(around)) {
          if (Y.isDeleted(ds, around.id)) return true;
        }
      }
    }
    return false;
  }

  private nextChange() {
    return new Promise<void>((resolve) => {
      const stop = this.subscribe(() => {
        stop();
        resolve();
      });
    });
  }

  private get textRefused() {
    return this.failure !== null && REFUSED_TEXT.has(this.failure.code);
  }

  private onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (origin !== SERVER) this.edited();
  };

  private edited() {
    const wasDirty = this.dirty;
    this.edits++;
    this.lastEditAt = Date.now();
    this.firstEditAt ??= this.lastEditAt;
    const patience = this.refused ? LAST_RETRY : RETRY_ON_EDIT;
    if (this.failure && this.running && !this.inFlight && this.lastEditAt - this.lastTryAt >= patience) {
      this.request().catch(() => {});
    } else {
      this.schedule();
    }
    if (!wasDirty) this.changed();
  }

  private schedule() {
    clearTimeout(this.timer);
    if (!this.running || this.inFlight) return;
    let at: number;
    if (this.failure) at = this.failure.retryAt;
    else if (this.dirty) at = Math.min(this.lastEditAt + PAUSE, (this.firstEditAt ?? this.lastEditAt) + LONGEST_WAIT);
    else return;
    if (at === Infinity) return;
    this.timer = setTimeout(() => {
      // A send on page hide may have confirmed everything since.
      if (this.failure || this.dirty) this.request().catch(() => {});
    }, Math.max(0, at - Date.now()));
  }

  /** Rejects on failure, after recording it and planning the retry. */
  private request(withEdits = true): Promise<void> {
    clearTimeout(this.timer);
    this.lastTryAt = Date.now();
    const attempt = this.attempt(withEdits);
    if (attempt.hasEdits) this.firstEditAt = null;
    const run = this.deliver(attempt, false).then(
      () => {
        // A successful pull proves that the chapter is back, but says nothing about text that was refused.
        if (attempt.hasEdits || !this.dirty || !this.textRefused) {
          this.failure = null;
          this.failures = 0;
        }
        this.settle();
      },
      (error: unknown) => {
        this.fail(error);
        this.settle();
        throw error;
      },
    );
    this.inFlight = run;
    return run;
  }

  private settle() {
    this.inFlight = null;
    this.schedule();
    this.changed();
  }

  /** Taken in one go, so that the update, the vector and the count describe the same moment. */
  private attempt(withEdits: boolean): Attempt {
    const hasEdits = withEdits && this.dirty;
    const bytes = hasEdits ? Y.encodeStateAsUpdate(this.doc, this.confirmed) : null;
    const vector = Y.encodeStateVector(this.doc);
    return {
      // Two bytes is an update with nothing in it.
      request: {
        update: bytes && bytes.length > 2 ? toBase64(bytes) : "",
        stateVector: toBase64(vector),
        day: localDay(),
      },
      edits: this.edits,
      vector,
      hasEdits,
      whole: hasEdits && this.confirmed === undefined,
    };
  }

  private async deliver(attempt: Attempt, closing: boolean) {
    const askedAt = Date.now();
    if (attempt.hasEdits) {
      this.uploads++;
      this.changed();
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      const patience = TIMEOUT + attempt.request.update.length / SLOWEST;
      timeout = setTimeout(() => reject(new ApiError("offline", MESSAGES.offline)), patience);
    });
    try {
      const response = await Promise.race([this.transport(attempt.request, closing), late]).finally(() => {
        if (attempt.hasEdits) this.uploads--;
      });
      if (typeof response?.update !== "string" || typeof response.revision !== "number") {
        throw new ApiError("server", FALLBACK);
      }
      const overtaken = attempt.edits < this.confirmedEdits;
      const wentBack = !overtaken && response.revision < this.revision;
      const lacksText = response.resend === true || wentBack;
      // Yjs drops words for good when the paragraph around them is removed, so an answer may only be taken in while
      // the server has everything that is here. Otherwise the next request, which is already due, brings it again.
      const sent = Math.max(attempt.hasEdits ? attempt.edits : 0, this.confirmedEdits);
      if (this.edits === sent && (!lacksText || attempt.whole)) {
        if (response.update) this.applyServerUpdate(fromBase64(response.update));
        this.answered = true;
        this.answers++;
      }
      this.confirm(attempt, response, askedAt, overtaken, lacksText);
    } finally {
      clearTimeout(timeout);
    }
  }

  /** `overtaken` by a later send when the page was hidden. */
  private confirm(attempt: Attempt, response: SyncResponse, askedAt: number, overtaken: boolean, lacksText: boolean) {
    if (!overtaken) {
      const { savedAt, today } = response;
      this.savedAt = savedAt;
      this.deleted = response.deleted === true;
      this.report = { day: attempt.request.day, project: today.project, all: today.all, savedAt, askedAt, heardAt: Date.now() };
      this.wordCount = response.wordCount;
      this.projectWordCount = response.projectWordCount;
      this.revision = response.revision;
    }
    if (lacksText) {
      // The server was restored from a backup and lacks text it once confirmed.
      this.confirmed = undefined;
      this.edited();
      if (++this.resends > MOST_RESENDS) throw new ApiError("invalid", MESSAGES.invalid);
    } else if (!overtaken) {
      this.resends = 0;
      if (attempt.hasEdits) {
        this.confirmed = attempt.vector;
        this.confirmedEdits = attempt.edits;
      }
    }
    this.changed();
  }

  private fail(error: unknown) {
    const code = error instanceof ApiError ? error.code : "server";
    const wait = Math.min(LAST_RETRY, FIRST_RETRY * 2 ** this.failures++);
    this.failure = {
      code,
      retryAt: REFUSED_TEXT.has(code) || REFUSED_CHAPTER.has(code)
        ? Infinity
        : Date.now() + Math.max(FIRST_RETRY, wait * (0.5 + Math.random() / 2)),
    };
    // The server may be missing something we believe it has: send the whole chapter next time.
    if (code === "invalid") this.confirmed = undefined;
  }

  private changed() {
    this.listeners.forEach((listener) => listener());
  }
}
