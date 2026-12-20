import type { TreeNode } from "@/lib/types";

export interface Change<T> {
  /** What the writer sees at once. Applied again on top of every answer that arrives before this change's own. */
  show?(tree: TreeNode[]): TreeNode[];
  send(): Promise<T>;
  /** What the server's answer makes of the tree as the server last knew it. */
  settle(tree: TreeNode[], answer: T): TreeNode[];
}

const WORDS_EVERY = 2_000;

/**
 * The chapters as the server knows them, plus the changes it has not answered yet. Changes go out one at a time in
 * order. A refused change is simply left out, so nothing newer is lost with it.
 */
export class TreeQueue {
  private known: TreeNode[];
  private shown: TreeNode[];
  private waiting: ((tree: TreeNode[]) => TreeNode[])[] = [];
  private last: Promise<unknown> = Promise.resolve();
  private changed = false;
  private listeners = new Set<() => void>();

  /** The open chapter's count comes with its text, so it is newer than the one in any tree. */
  private words: { id: string; count: number } | null = null;
  private wordsShownAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(tree: TreeNode[]) {
    this.known = this.shown = tree;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.shown;

  /** Rejects when the server refuses the change, after the tree has gone back. */
  run<T>(change: Change<T>): Promise<T> {
    const show = change.show ?? ((tree) => tree);
    this.changed = true;
    this.waiting.push(show);
    this.show();
    const answered = this.last.then(() => change.send()).then(
      (answer) => {
        this.drop(show);
        this.know(change.settle(this.known, answer));
        return answer;
      },
      (error: unknown) => {
        this.drop(show);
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

  /** Every new count redraws the chapter list, so they are shown only now and then. */
  setWords(id: string, count: number) {
    this.words = { id, count };
    const known = this.counted(this.known);
    if (known === this.known) return;
    this.known = known;
    const wait = this.wordsShownAt + WORDS_EVERY - Date.now();
    const show = () => {
      this.timer = undefined;
      this.wordsShownAt = Date.now();
      this.show();
    };
    if (wait <= 0) show();
    else this.timer ??= setTimeout(show, wait);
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

  private drop(show: (tree: TreeNode[]) => TreeNode[]) {
    this.waiting.splice(this.waiting.indexOf(show), 1);
  }

  private show() {
    this.shown = this.waiting.reduce((tree, show) => show(tree), this.known);
    this.listeners.forEach((listener) => listener());
  }
}
