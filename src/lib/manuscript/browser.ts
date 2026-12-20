import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { api } from "@/lib/api";
import type { SyncResponse } from "@/lib/types";
import { Sessions, type Browser, type LocalCopy, type Marks } from "./session";

const PREFIX = "longhand:";
/** Browsers refuse keepalive requests above 64 KB. */
const KEEPALIVE_LIMIT = 60 * 1024;
const OPEN_TIMEOUT = 5_000;
/** On the disk itself before it counts as stored, for power cuts. Costs about a millisecond, and not while typing. */
const STRICT: IDBTransactionOptions = { durability: "strict" };

/** Resolves once the transaction is complete, not merely requested. */
function transact(db: IDBDatabase, store: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, mode, STRICT);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    run(transaction.objectStore(store));
  });
}

export const openLocal: Browser["openLocal"] = (documentId, doc): LocalCopy => {
  const persistence = new IndexeddbPersistence(PREFIX + documentId, doc);
  let gone = false;
  let writeFailed = false;
  let repair: Promise<void> | null = null;
  let begun: IDBTransaction | null = null;

  // A transaction left alone ends only after the page has heard back from it, and the next one waits for that. While
  // the page is busy with fast typing they pile up, and a crash takes them all. Committed ones finish without the page.
  const commitWrite = (_update: Uint8Array, origin: unknown) => {
    if (origin !== persistence) begun?.commit();
    begun = null;
  };
  const close = () => {
    doc.off("update", commitWrite);
    void persistence.destroy().catch(() => {});
  };

  // y-indexeddb reports neither a failed open nor a failed write. Reading a key rejects when the open failed,
  // and failed transactions surface as events on the database.
  const opened = persistence.get("opened").then(() => {
    const db = persistence.db!;
    const begin = db.transaction.bind(db);
    db.transaction = (stores, mode) => (begun = begin(stores, mode, STRICT));
    // After y-indexeddb's own listener, so that its write has just been queued.
    doc.on("update", commitWrite);
    db.addEventListener("abort", () => {
      writeFailed = true;
    });
    for (const event of ["close", "versionchange"]) {
      db.addEventListener(event, () => {
        gone = true;
        close();
      });
    }
  });
  const loaded = opened.then(() => persistence.whenSynced).then(() => {});

  /** Yjs holds back everything typed after a missing write, so one failure spoils the copy until it is whole again. */
  const writeWhole = () => {
    writeFailed = false;
    return transact(persistence.db!, "updates", "readwrite", (store) => {
      store.add(Y.encodeStateAsUpdate(doc));
      store.transaction.commit();
    });
  };

  return {
    origin: persistence,
    loaded,
    async written() {
      await loaded;
      if (gone) throw new Error("The browser deleted this chapter's copy.");
      // Transactions on one store run in order, so this one completes after every write before it.
      await transact(persistence.db!, "updates", "readonly", (store) => {
        store.getKey(0);
        store.transaction.commit();
      });
      while (repair || writeFailed) {
        repair ??= writeWhole().finally(() => {
          repair = null;
        });
        await repair;
      }
    },
    close,
  };
};

let marksDatabase: Promise<IDBDatabase> | null = null;
function openMarks() {
  const forget = () => {
    marksDatabase = null;
  };
  marksDatabase ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("longhand-unconfirmed", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("marks");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.onclose = forget;
      resolve(request.result);
    };
    setTimeout(() => reject(new Error("Browser storage did not open.")), OPEN_TIMEOUT);
  }).catch((error: unknown) => {
    forget();
    throw error;
  });
  return marksDatabase;
}

async function withMarks(mode: IDBTransactionMode, run: (store: IDBObjectStore) => void) {
  await transact(await openMarks(), "marks", mode, run);
}

const marks: Marks = {
  async all() {
    const found = new Map<string, number>();
    await withMarks("readonly", (store) => {
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        found.set(String(cursor.key), cursor.value as number);
        cursor.continue();
      };
    });
    return found;
  },
  set: (key, edit) =>
    withMarks("readwrite", (store) => {
      store.put(edit, key);
      store.transaction.commit();
    }),
  clear: (entries) =>
    withMarks("readwrite", (store) => {
      for (const [key, edit] of entries) {
        const request = store.get(key);
        request.onsuccess = () => {
          if (request.result === edit) store.delete(key);
        };
      }
    }),
};

const browser: Browser = {
  openLocal,
  marks,
  openChannel(documentId, receive) {
    const channel = new BroadcastChannel(PREFIX + documentId);
    channel.onmessage = (event) => receive(event.data);
    return { post: (message) => channel.postMessage(message), close: () => channel.close() };
  },
  send(documentId, request, closing) {
    const keepalive = closing && JSON.stringify(request).length < KEEPALIVE_LIMIT;
    return api<SyncResponse>(`/api/documents/${documentId}/sync`, { body: request, keepalive });
  },
  async localDocumentIds() {
    if (typeof indexedDB === "undefined") return [];
    const names = (await indexedDB.databases()).map((database) => database.name ?? "");
    return names.filter((name) => name.startsWith(PREFIX)).map((name) => name.slice(PREFIX.length));
  },
  // Open windows close their connection when asked to, so this waits for them instead of failing.
  deleteLocal: (documentId) =>
    new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(PREFIX + documentId);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    }),
  isVisible: () => document.visibilityState === "visible",
};

let shared: Sessions | null = null;

/** The chapters open in this window. Browser only. */
export function sessions(): Sessions {
  if (shared) return shared;
  const made = new Sessions(browser);
  shared = made;
  window.addEventListener("focus", () => made.wake());
  window.addEventListener("online", () => made.wake());
  window.addEventListener("pagehide", () => made.hide());
  document.addEventListener("visibilitychange", () => (browser.isVisible() ? made.wake() : made.hide()));
  window.addEventListener("beforeunload", (event) => {
    if (made.atRisk()) event.preventDefault();
  });
  return made;
}
