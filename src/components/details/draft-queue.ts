// Framework-free save queue for the book details form. useProjectDraft owns one per page.

export const DEBOUNCE_MS = 800;
/** Typing never holds a save back longer than this, however steady it is. */
export const MAX_WAIT_MS = 5_000;
export const RETRY_MS = 2_000;
/** Browsers refuse keepalive bodies above 64 KB, so stay under that with headroom. */
export const KEEPALIVE_LIMIT = 60 * 1024;
export const NOT_SAVED = "Not saved yet. Fix the problem beside the field.";
const COULD_NOT_SAVE = "Could not save. Try again.";

export interface QueueStatus {
  kind: "unsaved" | "saving" | "saved" | "error";
  message?: string;
  /** True while a server save keeps failing and is being retried. Drives the leave-page warning. */
  failing: boolean;
}

export type Patch = Record<string, unknown>;

/** The PATCH body for one field. Front matter sends only its own key, because the server merges it key by key. */
export function fieldPatch(name: string, value: unknown): Patch {
  const [head, sub] = name.split(".");
  return head === "frontMatter" ? { frontMatter: { [sub]: value } } : { [name]: value };
}

/** Keeps unsaved edits outside the page, so they survive a closed tab. Clearing happens once the newest is saved. */
export interface DraftKeep {
  write(name: string, patch: Patch): void;
  clear(name: string): void;
}

export interface DraftQueueOptions {
  debounceMs?: number;
  retryMs?: number;
  maxWaitMs?: number;
  /** Sends one PATCH. A thrown Error's message is shown to the writer. */
  send(patch: Record<string, unknown>, options: { keepalive: boolean }): Promise<void>;
  onStatus(status: QueueStatus): void;
  keep?: DraftKeep;
}

export interface DraftQueue {
  /**
   * Records an edit with the PATCH body built from the draft after it. Null means the draft is not valid,
   * so nothing is sent, and that is only reported once the writer leaves the field. Text waits debounceMs, but never longer than maxWaitMs; now sends straight away.
   */
  change(name: string, patch: Patch | null, now?: boolean): void;
  /** Sends a waiting field now, for example on blur, or reports that it can't be sent as it is. */
  commit(name: string): void;
  /** Sends every waiting or retrying field now, at once and with keepalive, for when the page is leaving. */
  flush(): void;
  /** Tries every failed save again now. */
  retry(): void;
  /** Clears timers. Tests use it; the page never stops the queue, so failed saves keep retrying. */
  dispose(): void;
}

interface Failure {
  message: string;
  retry: boolean;
}

export function createDraftQueue(options: DraftQueueOptions): DraftQueue {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  const retryMs = options.retryMs ?? RETRY_MS;
  const maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  // When the current unsent run of edits began, for the longest-wait rule.
  const since = new Map<string, number>();
  const retrying = new Map<string, ReturnType<typeof setTimeout>>();
  const failures = new Map<string, Failure>();
  // The newest PATCH body per field, with the order it was written in. Saves always send this.
  const latest = new Map<string, { patch: Patch | null; version: number }>();
  // The newest version the server has confirmed per field. An older save that lands later is sent again.
  const acked = new Map<string, number>();
  let counter = 0;
  // One chain per top-level field, so saves of the same field go out one after another.
  const chains = new Map<string, Promise<void>>();
  let inFlight = 0;

  function emit() {
    const last = [...failures.values()].at(-1);
    const failing = [...failures.values()].some((failure) => failure.retry);
    if (last) {
      options.onStatus({ kind: "error", message: last.message, failing });
    } else if (waiting.size > 0 || [...latest.values()].some(({ patch }) => patch === null)) {
      options.onStatus({ kind: "unsaved", failing: false });
    } else if (inFlight > 0) {
      options.onStatus({ kind: "saving", failing: false });
    } else {
      options.onStatus({ kind: "saved", failing: false });
    }
  }

  async function run(name: string, keepalive: boolean) {
    const current = latest.get(name);
    if (!current?.patch) {
      failures.set(name, { message: NOT_SAVED, retry: false });
      emit();
      return;
    }
    const { patch, version } = current;
    const keep = keepalive && new TextEncoder().encode(JSON.stringify(patch)).length < KEEPALIVE_LIMIT;
    inFlight += 1;
    emit();
    let saved = false;
    try {
      await options.send(patch, { keepalive: keep });
      saved = true;
    } catch (error) {
      failures.set(name, {
        message: error instanceof Error && error.message ? error.message : COULD_NOT_SAVE,
        retry: true,
      });
      scheduleRetry(name);
    } finally {
      inFlight -= 1;
    }
    if (saved) {
      failures.delete(name);
      if (version < (acked.get(name) ?? 0)) {
        // A newer value is already on the server, so this older one must not stand. Send the newest again.
        enqueue(name, false);
      } else {
        acked.set(name, version);
        if (latest.get(name)?.version === version) options.keep?.clear(name);
      }
    }
    emit();
  }

  function enqueue(name: string, keepalive: boolean) {
    const key = name.split(".")[0];
    since.delete(name);
    chains.set(key, (chains.get(key) ?? Promise.resolve()).then(() => run(name, keepalive)));
  }

  function scheduleRetry(name: string) {
    if (retrying.has(name)) return;
    retrying.set(
      name,
      setTimeout(() => {
        retrying.delete(name);
        enqueue(name, false);
      }, retryMs),
    );
  }

  function change(name: string, patch: Patch | null, now = false) {
    counter += 1;
    latest.set(name, { patch, version: counter });
    if (patch) options.keep?.write(name, patch);
    // The writer is fixing it. Whether it is right now is told again when it is sent or left.
    if (failures.get(name)?.retry === false) failures.delete(name);
    clearTimeout(waiting.get(name));
    waiting.delete(name);
    if (now) {
      enqueue(name, false);
      return;
    }
    if (!patch) {
      emit();
      return;
    }
    const started = since.get(name) ?? Date.now();
    since.set(name, started);
    const delay = Math.max(0, Math.min(debounceMs, started + maxWaitMs - Date.now()));
    waiting.set(
      name,
      setTimeout(() => {
        waiting.delete(name);
        enqueue(name, false);
      }, delay),
    );
    emit();
  }

  function commit(name: string) {
    const timer = waiting.get(name);
    if (timer === undefined && latest.get(name)?.patch !== null) return;
    clearTimeout(timer);
    waiting.delete(name);
    enqueue(name, false);
  }

  function flush() {
    // Sent directly, not behind the chain: the page may be gone before a queued save would start.
    for (const [name, timer] of waiting) {
      clearTimeout(timer);
      since.delete(name);
      void run(name, true);
    }
    waiting.clear();
    for (const [name, timer] of retrying) {
      clearTimeout(timer);
      void run(name, true);
    }
    retrying.clear();
  }

  function retry() {
    for (const name of retrying.keys()) failures.delete(name);
    flush();
  }

  function dispose() {
    for (const timer of [...waiting.values(), ...retrying.values()]) clearTimeout(timer);
    waiting.clear();
    retrying.clear();
  }

  return { change, commit, flush, retry, dispose };
}
