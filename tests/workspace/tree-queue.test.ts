import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TreeQueue, type Change } from "@/components/workspace/tree-queue";
import { moveNode, removeNode } from "@/components/workspace/tree-updates";
import type { TreeNode } from "@/lib/types";
import { BOOK } from "./book";

/** A change whose answer arrives when the test says so. */
function held<T>(change: Omit<Change<T>, "send">) {
  let answer!: (value: T) => void;
  let refuse!: (error: Error) => void;
  const send = vi.fn(() => new Promise<T>((resolve, reject) => { answer = resolve; refuse = reject; }));
  return { change: { ...change, send }, send, answer: (value: T) => answer(value), refuse: (error: Error) => refuse(error) };
}
const rename = (id: string, title: string) => {
  const apply = (tree: TreeNode[]) => tree.map((n) => (n.id === id ? { ...n, title } : n));
  return held<null>({ show: apply, settle: apply });
};
const move = (id: string, parentId: string, index: number) =>
  held<TreeNode[]>({ show: (tree) => moveNode(tree, id, { parentId, section: "body", index }), settle: (_, answer) => answer });
const title = (queue: TreeQueue, id: string) => queue.getSnapshot().find((n) => n.id === id)?.title;
const parent = (queue: TreeQueue, id: string) => queue.getSnapshot().find((n) => n.id === id)?.parentId;
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("TreeQueue", () => {
  it("shows a change at once and sends changes one at a time, in order", async () => {
    const queue = new TreeQueue(BOOK);
    const first = move("one", "light", 0);
    const second = move("two", "light", 0);
    const done = [queue.run(first.change), queue.run(second.change)];
    expect([parent(queue, "one"), parent(queue, "two")]).toEqual(["light", "light"]);
    await settled();
    expect(second.send).not.toHaveBeenCalled();
    first.answer(moveNode(BOOK, "one", { parentId: "light", section: "body", index: 0 }));
    await settled();
    expect(second.send).toHaveBeenCalledOnce();
    second.answer(BOOK);
    await Promise.all(done);
  });

  it("does not let a late answer undo a newer change", async () => {
    const queue = new TreeQueue(BOOK);
    const first = move("one", "light", 0);
    const second = rename("two", "Newer");
    void queue.run(first.change);
    void queue.run(second.change);
    await settled();
    // The server's tree was read before it knew about the rename.
    first.answer(BOOK);
    await settled();
    expect(title(queue, "two")).toBe("Newer");
  });

  it("takes back only the refused change, and goes on with the next", async () => {
    const queue = new TreeQueue(BOOK);
    const bad = held<null>({ show: (tree) => removeNode(tree, "three"), settle: (tree) => removeNode(tree, "three") });
    const good = rename("two", "Kept");
    const refused = expect(queue.run(bad.change)).rejects.toThrow("no");
    const kept = queue.run(good.change);
    expect(title(queue, "three")).toBeUndefined();
    await settled();
    bad.refuse(new Error("no"));
    await refused;
    expect([title(queue, "three"), title(queue, "two")]).toEqual(["three", "Kept"]);
    good.answer(null);
    await kept;
    expect(title(queue, "two")).toBe("Kept");
  });

  it("shows word counts at most every two seconds, and always the last one", () => {
    const queue = new TreeQueue(BOOK);
    const heard = vi.fn();
    queue.subscribe(heard);
    const words = () => queue.getSnapshot().find((n) => n.id === "one")?.wordCount;
    queue.setWords("one", 101);
    queue.setWords("one", 102);
    queue.setWords("one", 103);
    expect([words(), heard.mock.calls.length]).toEqual([101, 1]);
    vi.advanceTimersByTime(2_000);
    expect([words(), heard.mock.calls.length]).toEqual([103, 2]);
    queue.setWords("one", 103);
    vi.advanceTimersByTime(5_000);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("keeps the last count of a chapter that is left before it was shown", () => {
    const queue = new TreeQueue(BOOK);
    queue.setWords("one", 101);
    queue.setWords("one", 120);
    queue.setWords("two", 201);
    vi.advanceTimersByTime(2_000);
    expect(queue.getSnapshot().filter((n) => ["one", "two"].includes(n.id)).map((n) => n.wordCount)).toEqual([120, 201]);
  });

  it("keeps the open chapter's own count when an answer brings an older one", async () => {
    const queue = new TreeQueue(BOOK);
    queue.setWords("one", 150);
    const refresh = held<TreeNode[]>({ settle: (_, answer) => answer });
    const done = queue.run(refresh.change);
    await settled();
    refresh.answer(BOOK);
    await done;
    expect(queue.getSnapshot().find((n) => n.id === "one")?.wordCount).toBe(150);
  });

  it("takes a fresh tree from the page only while nothing was changed here", async () => {
    const queue = new TreeQueue(BOOK);
    queue.seed(removeNode(BOOK, "three"));
    expect(title(queue, "three")).toBeUndefined();
    const change = rename("two", "Mine");
    const done = queue.run(change.change);
    await settled();
    change.answer(null);
    await done;
    queue.seed(BOOK);
    expect(title(queue, "two")).toBe("Mine");
  });
});
