// Framework-free queue for user preferences. One request goes out at a time, in order. Changes that wait
// while a request is out are merged into the next one, so an older value never reaches the server last.

export type PreferenceStatus = "saving" | "saved" | "error";

export interface PreferenceQueueOptions<T> {
  send(patch: Partial<T>): Promise<void>;
  /** Called with a copy of the values whenever they change, including previews and rollbacks. */
  onValues(values: T): void;
  onStatus(status: PreferenceStatus): void;
}

export interface PreferenceQueue<T> {
  /** Shows values at once without sending them. */
  preview(patch: Partial<T>): void;
  /** Shows values at once and sends them. Resolves true when they are saved, false when they were undone. */
  save(patch: Partial<T>): Promise<boolean>;
  /** Sends again what the last failure undid. */
  retry(): void;
}

export function createPreferenceQueue<T extends object>(
  initial: T,
  options: PreferenceQueueOptions<T>,
): PreferenceQueue<T> {
  let values: T = { ...initial };
  // The last values the server accepted. A failed key goes back to these.
  const committed: T = { ...initial };
  // Each change gets a number. A failed key is undone only if nothing changed it after the failed request.
  let counter = 0;
  const versions = new Map<keyof T, number>();
  const pending = new Map<keyof T, { value: T[keyof T]; version: number }>();
  // Changes undone since the queue last came to rest, so a later save that works cannot hide them.
  const undone = new Map<keyof T, T[keyof T]>();
  const waiters: { key: keyof T; version: number; resolve: (saved: boolean) => void }[] = [];
  let inFlight = false;

  function apply(patch: Partial<T>): number {
    const version = ++counter;
    values = { ...values, ...patch };
    for (const key of Object.keys(patch) as (keyof T)[]) versions.set(key, version);
    options.onValues({ ...values });
    return version;
  }

  function settle(key: keyof T, version: number, saved: boolean) {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (waiter.key === key && waiter.version <= version) {
        waiter.resolve(saved);
        waiters.splice(index, 1);
      }
    }
  }

  function pump() {
    if (inFlight || pending.size === 0) return;
    const body: Partial<T> = {};
    const sent = new Map<keyof T, number>();
    for (const [key, entry] of pending) {
      body[key] = entry.value;
      sent.set(key, entry.version);
    }
    pending.clear();
    inFlight = true;
    options.onStatus("saving");

    const finish = (saved: boolean) => {
      for (const [key, version] of sent) {
        if (saved) {
          committed[key] = body[key] as T[keyof T];
        } else if (versions.get(key) === version) {
          values = { ...values, [key]: committed[key] };
          undone.set(key, body[key] as T[keyof T]);
        }
        settle(key, version, saved);
      }
      inFlight = false;
      options.onValues({ ...values });
      pump();
      if (!inFlight && pending.size === 0) options.onStatus(saved && undone.size === 0 ? "saved" : "error");
    };
    options.send(body).then(
      () => finish(true),
      () => finish(false),
    );
  }

  function save(patch: Partial<T>) {
    // A change made after the failure was shown is a fresh start. One made before only replaces its own key.
    if (!inFlight) undone.clear();
    for (const key of Object.keys(patch) as (keyof T)[]) undone.delete(key);
    const version = apply(patch);
    const results = (Object.keys(patch) as (keyof T)[]).map(
      (key) =>
        new Promise<boolean>((resolve) => {
          waiters.push({ key, version, resolve });
          pending.set(key, { value: patch[key] as T[keyof T], version });
        }),
    );
    options.onStatus("saving");
    pump();
    return Promise.all(results).then((all) => all.every(Boolean));
  }

  return {
    preview(patch) {
      apply(patch);
    },
    save,
    retry() {
      if (undone.size > 0) void save(Object.fromEntries(undone) as Partial<T>);
    },
  };
}
