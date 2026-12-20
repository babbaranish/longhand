/**
 * Just enough IndexedDB to run y-indexeddb and browser.ts in Node, with what matters here kept true to a browser:
 * transactions on a database run one after another, a transaction ends by itself only after the page has heard back
 * from its requests, and commit() ends it without the page. `crash` gives what is left when the page dies.
 */
type Stores = Map<string, Map<number, unknown>>;
type Handler = ((event: { target: unknown }) => void) | null;
interface Range {
  lower?: number;
  lowerOpen?: boolean;
  upper?: number;
  upperOpen?: boolean;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const copy = (stores: Stores): Stores => new Map([...stores].map(([name, rows]) => [name, new Map(rows)]));
const inside = (key: number, range?: Range | number | null) => {
  if (range === undefined || range === null) return true;
  if (typeof range === "number") return key === range;
  const { lower = -Infinity, upper = Infinity, lowerOpen, upperOpen } = range;
  return (lowerOpen ? key > lower : key >= lower) && (upperOpen ? key < upper : key <= upper);
};

class Request {
  onsuccess: Handler = null;
  onerror: Handler = null;
  result: unknown;
  error: Error | null = null;
  constructor(
    readonly run: (stores: Stores) => unknown,
    readonly isWrite = false,
  ) {}
}

class Transaction {
  oncomplete: Handler = null;
  onabort: Handler = null;
  error: Error | null = null;
  committing = false;
  requests: Request[] = [];

  commit() {
    this.committing = true;
  }

  objectStore(name: string) {
    const ask = (run: (rows: Map<number, unknown>) => unknown, isWrite = false) => {
      const request = new Request((stores) => run(stores.get(name)!), isWrite);
      this.requests.push(request);
      return request;
    };
    const keys = (rows: Map<number, unknown>, range?: Range | number | null) =>
      [...rows.keys()].filter((key) => inside(key, range)).sort((a, b) => a - b);
    return {
      transaction: this,
      add: (value: unknown) => ask((rows) => void rows.set(Math.max(0, ...rows.keys()) + 1, value), true),
      put: (value: unknown, key: number) => ask((rows) => void rows.set(key, value), true),
      delete: (range: Range | number) => ask((rows) => keys(rows, range).forEach((key) => rows.delete(key)), true),
      get: (key: number) => ask((rows) => rows.get(key)),
      getKey: (range: number) => ask((rows) => keys(rows, range)[0]),
      getAll: (range?: Range) => ask((rows) => keys(rows, range).map((key) => rows.get(key))),
      count: (range?: Range) => ask((rows) => keys(rows, range).length),
      openKeyCursor: (range: Range | null) =>
        ask((rows) => {
          const key = keys(rows, range).at(-1);
          return key === undefined ? null : { key, continue() {} };
        }),
    };
  }
}

class File {
  stores: Stores = new Map();
  queue: Transaction[] = [];
  listeners: [string, () => void][] = [];
  private pumping = false;

  constructor(private readonly factory: FakeIndexedDb) {}

  tell(event: string) {
    this.listeners.forEach(([name, listener]) => name === event && listener());
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    await tick();
    while (this.queue.length > 0) {
      await this.finish(this.queue[0]);
      this.queue.shift();
    }
    this.pumping = false;
  }

  private async finish(transaction: Transaction) {
    const staged = copy(this.stores);
    for (let done = 0; done < transaction.requests.length; done++) {
      const request = transaction.requests[done];
      if (request.isWrite && this.factory.shouldFail()) {
        // As when the disk is full: found out while committing, so the transaction hears of it and the request doesn't.
        transaction.error = new Error("QuotaExceededError");
        transaction.onabort?.({ target: transaction });
        this.tell("abort");
        await tick();
        return;
      }
      request.result = request.run(staged);
      request.onsuccess?.({ target: request });
      await tick();
    }
    this.stores = staged;
    transaction.oncomplete?.({ target: transaction });
    await tick();
  }
}

export class FakeIndexedDb {
  files = new Map<string, File>();
  /** Which writes fail, counted from 1 from the moment this is set. */
  private failing = new Set<number>();
  private written = 0;

  failWrites(...ordinals: number[]) {
    this.failing = new Set(ordinals);
    this.written = 0;
  }

  shouldFail() {
    return this.failing.has(++this.written);
  }

  open(name: string) {
    const request = new Request(() => undefined) as Request & { onupgradeneeded: Handler };
    let file = this.files.get(name);
    const isNew = !file;
    if (!file) this.files.set(name, (file = new File(this)));
    const { stores, queue, listeners } = file;
    const opened = file;
    request.result = {
      createObjectStore: (store: string) => void stores.set(store, new Map()),
      transaction: () => {
        const transaction = new Transaction();
        queue.push(transaction);
        void opened.pump();
        return transaction;
      },
      addEventListener: (event: string, listener: () => void) => void listeners.push([event, listener]),
      close() {},
    };
    setImmediate(() => {
      if (isNew) request.onupgradeneeded?.({ target: request });
      request.onsuccess?.({ target: request });
    });
    return request;
  }

  /** The page dies now. What it had committed is carried out, up to the first transaction that still needed it. */
  crash(): FakeIndexedDb {
    const after = new FakeIndexedDb();
    for (const [name, file] of this.files) {
      const kept = new File(after);
      kept.stores = copy(file.stores);
      for (const transaction of file.queue) {
        if (!transaction.committing) break;
        transaction.requests.forEach((request) => request.run(kept.stores));
      }
      after.files.set(name, kept);
    }
    return after;
  }
}

export const FakeKeyRange = {
  lowerBound: (lower: number, lowerOpen = false): Range => ({ lower, lowerOpen }),
  upperBound: (upper: number, upperOpen = false): Range => ({ upper, upperOpen }),
};
