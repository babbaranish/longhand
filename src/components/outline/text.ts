// Summaries and notes on their way to the server. One per open book, so it outlives the outline on the screen.
import { browserStorage, fieldOf, keepCopies, planRestore, readCopies, valueOfPatch, type CopyStorage } from "@/components/details/draft-copies";
import { createDraftQueue, fieldPatch, type QueueStatus } from "@/components/details/draft-queue";
import { TextGuard } from "@/components/details/text-guard";
import type { TreeQueue } from "@/components/workspace/tree-queue";
import { api } from "@/lib/api";
import { spokenName } from "@/lib/outline";
import type { SaveInfo } from "@/lib/save-info";
import type { TreeNode } from "@/lib/types";
import { planRows } from "./rows";

export type TextField = "description" | "notes";

const nameOf = (id: string, field: TextField) => `${field}:${id}`;
const partsOf = (name: string) => fieldOf(name).split(":") as [TextField, string];

/**
 * The tree holds what the server has; this holds only what was typed since, in the page and in this browser. It is kept
 * until the server has confirmed it, so a closed tab or a failed save loses nothing.
 */
export class OutlineText {
  private typed = new Map<string, string>();
  private guard = new TextGuard();
  /** Texts waiting for the writer to decide, by the name of their copy. */
  private conflicts = new Map<string, string>();
  /** Typed into an item that was deleted meanwhile. Sent if it comes back. */
  private orphans = new Set<string>();
  /** The field with the cursor keeps the text as typed. The server trims it, which would take a space away mid-sentence. */
  private editing: string | null = null;
  private confirmed = false;
  private status: QueueStatus = { kind: "saved", failing: false };
  private savedByHand: string | null | undefined;
  private info: SaveInfo;
  private listeners = new Set<() => void>();
  private copies;
  private queue;
  private key;

  constructor(private tree: TreeQueue, private projectId: string, private storage: CopyStorage = browserStorage()) {
    // Inside the prefix of the book details, so signing out also warns about these copies and clears them.
    this.key = `outline:${projectId}`;
    this.copies = keepCopies(storage, this.key, (name) => this.guard.baseOf(name), (name) => this.inWords(name));
    this.info = combineSave(tree.getSaveInfo(), this.status, false);
    this.queue = createDraftQueue({
      keep: { write: this.copies.write, clear: (name) => this.settle(name) },
      onStatus: (status) => {
        this.status = status;
        // The bar above the page says the same as the outline.
        this.tree.setTyping(this.textStatus().kind === "unsaved");
        this.tell();
      },
      send: async (patch) => {
        const [[name, value]] = Object.entries(patch);
        await this.store(name, String(value));
      },
    });
    tree.subscribe(this.tell);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSaveInfo = () => this.info;

  /** What was typed and is not in the tree yet, else null. */
  typedIn = (id: string, field: TextField) => this.typed.get(nameOf(id, field)) ?? null;
  /** Text saved in another window while this was typed. Nothing more is sent before the writer has chosen. */
  otherIn = (id: string, field: TextField) => this.guard.otherOf(nameOf(id, field));
  /** Unsent text of an earlier visit that the server's text has moved away from. The oldest first. */
  conflictIn = (id: string, field: TextField) => this.aside(nameOf(id, field))?.[1] ?? null;

  change(id: string, field: TextField, value: string, now = false) {
    const name = nameOf(id, field);
    if (this.editing === name) this.confirmed = false;
    if (!this.typed.has(name)) {
      this.guard.begin(name, this.stored(name) ?? "");
      // An earlier visit's text that nothing was done about yet would be written over.
      const left = readCopies(this.storage, this.key)[name];
      if (left) this.conflicts.set(this.copies.setAside(name), String(valueOfPatch(name, left.patch)));
    }
    this.typed.set(name, value);
    this.queue.change(name, fieldPatch(name, value.trim()), now);
    this.tell();
  }
  focus(id: string, field: TextField) {
    this.editing = nameOf(id, field);
    this.confirmed = false;
  }
  blur(id: string, field: TextField) {
    const name = nameOf(id, field);
    if (this.editing !== name) return;
    this.editing = null;
    if (this.confirmed) this.typed.delete(name);
    this.queue.commit(name);
    this.tell();
  }
  /** Puts the text in the box, of `otherIn` first and else of `conflictIn`, into the field, or leaves the field as it is. */
  resolve(id: string, field: TextField, useText: boolean) {
    const mine = nameOf(id, field);
    if (this.guard.otherOf(mine) !== null) {
      this.guard.decide(mine);
      if (useText) {
        this.typed.delete(mine);
        this.copies.clear(mine);
      } else this.queue.change(mine, fieldPatch(mine, (this.typed.get(mine) ?? "").trim()), true);
      this.tree.setTyping(this.textStatus().kind === "unsaved");
      this.tell();
      return;
    }
    const aside = this.aside(nameOf(id, field));
    if (!aside) return;
    const [name, value] = aside;
    this.conflicts.delete(name);
    if (useText) this.change(id, field, value, true);
    this.copies.clear(name);
    this.tell();
  }

  /**
   * Sends what an earlier visit could not, and keeps for the writer what was changed elsewhere since. Safe to call again.
   * Rejects when the server can't be reached.
   */
  async sendWaiting() {
    if (!Object.keys(this.copiesLeft()).length) return;
    // The page may be an old one the Back button brought up, and its text must not count as the server's.
    await this.readTree();
    const plan = planRestore(this.copiesLeft(), (name) => this.stored(name));
    const isText = ({ value }: { value: unknown }) => typeof value === "string";
    for (const name of plan.drop) this.copies.clear(name);
    for (const { name, value } of plan.send.filter(isText)) {
      const [field, id] = partsOf(name);
      this.copies.clear(name);
      this.change(id, field, String(value), true);
    }
    for (const { name, value } of plan.conflict.filter(isText)) this.conflicts.set(this.copies.setAside(name), String(value));
    this.tell();
  }

  /** Sends what is waiting or failed at once, for when the page is leaving. */
  flush = () => this.queue.flush();

  /** Resolves when nothing is waiting any more, whether it was saved or not. */
  async sendAll() {
    this.flush();
    while (this.status.kind === "unsaved" || this.status.kind === "saving") {
      await new Promise<void>((resolve) => {
        const stop = this.subscribe(() => {
          stop();
          resolve();
        });
      });
    }
  }

  async saveByHand() {
    await this.sendAll();
    // Goes to the end of the queue, so titles and moves on their way are saved by then too.
    await this.tree.run({ reads: true, send: async () => null, settle: (known) => known });
    this.savedByHand = this.tree.getSaveInfo().savedAt;
    this.tell();
  }

  retry = () => {
    this.tree.getSaveInfo().onRetry?.();
    this.queue.retry();
  };

  private async store(name: string, value: string): Promise<void> {
    // The writer took the other text while this was waiting.
    if (!this.typed.has(name)) return;
    if (this.stored(name) === undefined) {
      this.orphans.add(name);
      return;
    }
    const [field, id] = partsOf(name);
    await this.guard.save(
      name, value,
      async (was) => (await this.tree.edit(id, { [field]: value }, () => ({ [field]: was() })))[field],
      async () => {
        await this.readTree();
        return this.stored(name);
      },
    );
  }

  /** Text that waits for the writer to choose is not saved, although nothing is being sent. */
  private textStatus = (): QueueStatus =>
    (this.status.kind === "saved" && this.guard.isHolding() ? { kind: "unsaved", failing: false } : this.status);

  private readTree = () => this.tree.run({
    reads: true, send: () => api<TreeNode[]>(`/api/projects/${this.projectId}/nodes`), settle: (_, fresh) => fresh,
  });

  private aside = (name: string) => [...this.conflicts].find(([copy]) => fieldOf(copy) === name);

  /** Copies that nothing is done about yet. Those of a deleted item wait until it is back. */
  private copiesLeft() {
    return Object.fromEntries(Object.entries(readCopies(this.storage, this.key)).filter(
      ([name]) => !this.typed.has(name) && !this.conflicts.has(name) && this.stored(name) !== undefined,
    ));
  }

  private inWords(name: string): string {
    const [field, id] = partsOf(name);
    const row = planRows(this.tree.getSnapshot()).find((r) => r.id === id);
    return `${field === "notes" ? "Notes" : "Summary"} for ${row ? spokenName(row) : "a deleted item"}`;
  }

  private stored(name: string): string | undefined {
    const [field, id] = partsOf(name);
    return this.tree.getSnapshot().find((node) => node.id === id)?.[field];
  }

  /** The newest text of a field is with the server. */
  private settle(name: string) {
    if (this.orphans.has(name) || this.guard.otherOf(name) !== null) return;
    this.copies.clear(name);
    if (this.editing === name) this.confirmed = true;
    else this.typed.delete(name);
  }

  private tell = () => {
    for (const name of this.orphans) {
      const value = this.typed.get(name);
      if (this.stored(name) === undefined || value === undefined) continue;
      this.orphans.delete(name);
      this.queue.change(name, fieldPatch(name, value.trim()), true);
    }
    const tree = this.tree.getSaveInfo();
    const next = combineSave(tree, this.textStatus(), this.savedByHand !== undefined && this.savedByHand === tree.savedAt);
    if (next.phase === "failed") next.onRetry = this.retry;
    const before = this.info;
    if ((Object.keys(next) as (keyof SaveInfo)[]).some((key) => next[key] !== before[key])) this.info = next;
    this.listeners.forEach((listener) => listener());
  };
}

/** One answer for the titles, moves and status in the queue and for the text typed here. */
export function combineSave(tree: SaveInfo, text: QueueStatus, byHand: boolean): SaveInfo {
  // Text that failed is tried again every few seconds. That must not make the message come and go.
  if (tree.phase === "failed" || text.kind === "error") {
    return { ...tree, phase: "failed", manual: false, error: text.message ?? tree.error };
  }
  if (tree.phase === "saving") return { ...tree, manual: false };
  if (text.kind !== "saved") return { ...tree, phase: text.kind, manual: false, error: null };
  return { ...tree, phase: byHand ? "saved" : tree.phase, manual: byHand };
}

const texts = new WeakMap<TreeQueue, OutlineText>();
export function textOf(queue: TreeQueue, projectId: string): OutlineText {
  const known = texts.get(queue) ?? new OutlineText(queue, projectId);
  texts.set(queue, known);
  return known;
}
