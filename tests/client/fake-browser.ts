import * as Y from "yjs";
import type { Browser, Channel, LocalCopy } from "@/lib/manuscript/session";
import type { FakeServer } from "./fake-server";

/** One browser profile: what it stores outlives its windows. */
export class FakeProfile {
  stores = new Map<string, Uint8Array[]>();
  marks = new Map<string, number>();
  channels = new Set<FakeChannel>();
  /** Opening a local copy fails, hangs or works. */
  storage: "works" | "missing" | "hangs" = "works";
  diskFull = false;
  visible = true;
  opened = 0;
  closed = 0;

  constructor(readonly server: FakeServer) {}

  /** One window. `closing` collects the sends made as the page goes away. */
  window(closing: string[] = []): Browser {
    return {
      openLocal: (documentId, doc) => this.openLocal(documentId, doc),
      openChannel: (documentId, receive) => new FakeChannel(this, documentId, receive),
      send: (documentId, request, isClosing) => {
        if (isClosing) closing.push(documentId);
        return this.server.transport(request);
      },
      marks: {
        all: async () => new Map(this.marks),
        set: async (key, edit) => {
          if (this.storage !== "works" || this.diskFull) throw new Error("no storage");
          this.marks.set(key, edit);
        },
        clear: async (entries) => {
          for (const [key, edit] of entries) if (this.marks.get(key) === edit) this.marks.delete(key);
        },
      },
      localDocumentIds: async () => [...this.stores.keys()],
      isVisible: () => this.visible,
      deleteLocal: async (documentId) => void this.stores.delete(documentId),
    };
  }

  private openLocal(documentId: string, doc: Y.Doc): LocalCopy {
    this.opened++;
    const origin = {};
    let failed = false;
    const whole = () => this.stores.set(documentId, [Y.encodeStateAsUpdate(doc)]);
    let isOpen = true;
    const store = (update: Uint8Array, from: unknown) => {
      if (from === origin || !isOpen) return;
      if (this.diskFull) failed = true;
      else this.stores.set(documentId, [...(this.stores.get(documentId) ?? []), update]);
    };
    const load = async () => {
      if (this.storage === "missing") throw new Error("no storage");
      if (this.storage === "hangs") await new Promise(() => {});
      for (const update of this.stores.get(documentId) ?? []) Y.applyUpdate(doc, update, origin);
      doc.on("update", store);
    };
    return {
      origin,
      loaded: Promise.resolve().then(load),
      written: async () => {
        if (this.storage !== "works" || (failed && this.diskFull)) throw new Error("not written");
        if (failed) whole();
        failed = false;
      },
      close: () => {
        isOpen = false;
        this.closed++;
      },
    };
  }
}

class FakeChannel implements Channel {
  private lost = 0;
  constructor(
    private profile: FakeProfile,
    private documentId: string,
    private receive: Parameters<Browser["openChannel"]>[1],
  ) {
    profile.channels.add(this);
  }
  post(message: Parameters<Channel["post"]>[0]) {
    for (const other of this.profile.channels) {
      if (other === this || other.documentId !== this.documentId) continue;
      const sent = other.lost;
      queueMicrotask(() => other.lost === sent && other.receive(message));
    }
  }
  /** Loses the messages that are on their way here. */
  drop() {
    this.lost++;
  }
  close() {
    this.profile.channels.delete(this);
  }
}
