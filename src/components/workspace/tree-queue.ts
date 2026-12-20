import { KEEPALIVE_LIMIT } from "@/components/details/draft-queue";
import { api, ApiError } from "@/lib/api";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import type { TreeNode } from "@/lib/types";

export interface Change<T> {
  /** What the writer sees at once. Applied again on top of every answer that arrives before this change's own. */
  show?(tree: TreeNode[]): TreeNode[];
  send(): Promise<T>;
  /** What the server's answer makes of the tree as the server last knew it. */
  settle(tree: TreeNode[], answer: T): TreeNode[];
  /** Only reads the tree again, so it says nothing about what is saved. */
  reads?: boolean;
}

/** What can be changed in a node without moving it. */
export type NodeEdit = Partial<Pick<TreeNode, "title" | "description" | "notes" | "status">>;

/** The summary or notes an edit was made to, asked when it is sent. The server refuses to replace any other text. */
type Was = () => Partial<Pick<TreeNode, "description" | "notes">>;

type Step = (tree: TreeNode[]) => TreeNode[];
interface Edit {
  id: string;
  fields: NodeEdit;
  was?: Was;
}
interface Waiting {
  show: Step;
  reads?: boolean;
  edit?: Edit;
}
/** An edit is kept until it is saved or newer words replace it. Another change goes with the next one that is saved. */
type Failure = { error: string } & ({ edit: Edit; change?: undefined } | { edit?: undefined; change: Change<unknown> });

const patch = (id: string, fields: NodeEdit): Step => (tree) => tree.map((node) => (node.id === id ? { ...node, ...fields } : node));

/**
 * The chapters as the server knows them, plus the changes it has not answered yet. Changes go out one at a time in
 * order. A refused change is simply left out, so nothing newer is lost with it.
 */
export class TreeQueue {
  private known: TreeNode[];
  private shown: TreeNode[];
  private waiting: Waiting[] = [];
  private failures: Failure[] = [];
  private info = IDLE;
  /** Changes on their way or saved. A failed one leaves, so that it can be sent again. */
  private sent = new WeakMap<object, Promise<unknown>>();
  private last: Promise<unknown> = Promise.resolve();
  private changed = false;
  /** Summaries or notes typed in the outline that are not sent yet. */
  private typing = false;
  private listeners = new Set<() => void>();

  /** The open chapter's count comes with its text, so it is newer than the one in any tree. */
  private words: { id: string; count: number } | null = null;

  constructor(tree: TreeNode[]) {
    this.known = this.shown = tree;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.shown;

  /** For <SaveStatus>, with the same `subscribe`. Retry sends everything that failed once more. */
  getSaveInfo = (): SaveInfo => this.info;

  setTyping(on: boolean) {
    if (on === this.typing) return;
    this.typing = on;
    this.report();
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Rejects when the server refuses the change, after the tree has gone back. The same change object is saved only once:
   * a second retry, from a toast or the save indicator, gets the answer of the first.
   */
  run<T>(change: Change<T>): Promise<T> {
    const sent = this.sent.get(change) as Promise<T> | undefined;
    if (sent) return sent;
    this.failures = this.failures.filter((failure) => failure.change !== change);
    const answered = this.enqueue(change);
    this.sent.set(change, answered);
    return answered;
  }

  /**
   * Changes the title, summary, notes or status. Rejects like `run`. The refused words leave the tree, but `getSaveInfo`
   * still offers to send them again, unless the server has other text than `was`: that is for the writer to decide.
   */
  edit(id: string, fields: NodeEdit, was?: Was): Promise<TreeNode> {
    this.forget({ id, fields });
    return this.enqueue<TreeNode>({
      show: patch(id, fields),
      send: () => {
        const body = was ? { ...fields, was: was() } : fields;
        const keepalive = new TextEncoder().encode(JSON.stringify(body)).length < KEEPALIVE_LIMIT;
        return api<TreeNode>(`/api/nodes/${id}`, { method: "PATCH", body, keepalive });
      },
      // The server may have trimmed the words. The rest of its answer is left, because a count here can be newer.
      settle: (known, node) => {
        const names = Object.keys(fields) as (keyof NodeEdit)[];
        return patch(id, Object.fromEntries(names.map((name) => [name, node[name]])))(known);
      },
    }, { id, fields, was });
  }

  private enqueue<T>(change: Change<T>, edit?: Edit): Promise<T> {
    const entry: Waiting = { show: change.show ?? ((tree) => tree), reads: change.reads, edit };
    this.changed = true;
    this.waiting.push(entry);
    this.report();
    this.show();
    const answered = this.last.then(() => change.send()).then(
      (answer) => {
        this.drop(entry);
        const known = change.settle(this.known, answer);
        this.failures = this.failures.filter(({ edit }) => (edit ? known.some((n) => n.id === edit.id) : change.reads));
        this.report(change.reads ? undefined : new Date().toISOString());
        this.know(known);
        return answer;
      },
      (error: unknown) => {
        this.sent.delete(change);
        this.drop(entry);
        const refused = edit?.was && error instanceof ApiError && error.code === "conflict";
        if (!change.reads && !refused) this.fail(change, error, edit);
        this.report();
        this.show();
        throw error;
      },
    );
    this.last = answered.catch(() => {});
    return answered;
  }

  /** The page was read again. Ignored after the first change, because the two may have crossed. */
  seed(tree: TreeNode[]) {
    if (!this.changed && tree !== this.known) this.know(tree);
  }

  /** Shown at once: totals add the unsaved words to this count, and those drop to 0 as soon as the server has them. */
  setWords(id: string, count: number) {
    this.words = { id, count };
    if (this.counted(this.known) !== this.known) this.know(this.known);
  }

  private counted(tree: TreeNode[]): TreeNode[] {
    const { words } = this;
    if (!words || !tree.some((node) => node.id === words.id && node.wordCount !== words.count)) return tree;
    return tree.map((node) => (node.id === words.id ? { ...node, wordCount: words.count } : node));
  }

  private know(tree: TreeNode[]) {
    this.known = this.counted(tree);
    this.show();
  }

  private drop(entry: Waiting) {
    this.waiting.splice(this.waiting.indexOf(entry), 1);
  }

  private fail(change: Change<unknown>, reason: unknown, edit?: Edit) {
    const error = reason instanceof Error ? reason.message : "Something went wrong.";
    if (!edit) {
      // What is gone can't be moved or deleted, however often it is tried. The caller says so once.
      if (reason instanceof ApiError && reason.code === "not_found") return;
      this.failures.push({ error, change });
      return;
    }
    this.failures.push({ error, edit });
    // Newer words for the same field may already be on their way.
    for (const { edit: newer } of this.waiting) if (newer) this.forget(newer);
  }

  /** Leaves out of the failed edits what a newer edit replaces, so that a retry cannot bring old words back. */
  private forget({ id, fields: newer }: Edit) {
    this.failures = this.failures.flatMap((failure) => {
      if (failure.edit?.id !== id) return [failure];
      const fields = Object.fromEntries(Object.entries(failure.edit.fields).filter(([name]) => !(name in newer)));
      return Object.keys(fields).length ? [{ error: failure.error, edit: { ...failure.edit, fields } }] : [];
    });
  }

  private retry = () => {
    for (const { edit, change } of this.failures) (edit ? this.edit(edit.id, edit.fields, edit.was) : this.run(change)).catch(() => {});
  };

  private report(savedAt = this.info.savedAt) {
    const failure = this.failures.at(-1);
    const saving = this.waiting.some((w) => !w.reads);
    this.info = {
      phase: saving ? "saving" : failure ? "failed" : this.typing ? "unsaved" : savedAt ? "saved" : "idle",
      savedAt,
      manual: false,
      error: saving ? null : (failure?.error ?? null),
      onRetry: saving || !failure ? undefined : this.retry,
    };
  }

  private show() {
    this.shown = this.waiting.reduce((tree, { show }) => show(tree), this.known);
    this.listeners.forEach((listener) => listener());
  }
}
