import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TreeQueue, type Change } from "@/components/workspace/tree-queue";
import { moveNode, removeNode } from "@/components/workspace/tree-updates";
import { api, ApiError } from "@/lib/api";
import type { TreeNode } from "@/lib/types";
import { BOOK } from "./book";

vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: vi.fn() }));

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

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(api).mockReset();
});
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

  it("shows a confirmed count at once, and redraws only for a new one", () => {
    const queue = new TreeQueue(BOOK);
    const heard = vi.fn();
    queue.subscribe(heard);
    const words = () => queue.getSnapshot().find((n) => n.id === "one")?.wordCount;
    queue.setWords("one", 101);
    expect(words()).toBe(101);
    queue.setWords("one", 103);
    expect(words()).toBe(103);
    queue.setWords("one", 103);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("never lets stored plus unsaved words go down across saves", () => {
    const queue = new TreeQueue(BOOK);
    let live = 100;
    let confirmed = 100;
    const totals: number[] = [];
    const look = () => {
      const stored = queue.getSnapshot().reduce((sum, n) => sum + n.wordCount, 0);
      totals.push(stored + live - confirmed);
    };
    queue.subscribe(look);
    for (let save = 0; save < 4; save++) {
      for (let word = 0; word < 5; word++) {
        live++;
        look();
      }
      confirmed = live;
      queue.setWords("one", confirmed);
      look();
      vi.advanceTimersByTime(800);
      look();
    }
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect(totals.at(-1)).toBe(BOOK.reduce((sum, n) => sum + n.wordCount, 0) + 20);
  });

  it("keeps the last count of a chapter that is left", () => {
    const queue = new TreeQueue(BOOK);
    queue.setWords("one", 101);
    queue.setWords("one", 120);
    queue.setWords("two", 201);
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

  it("offers no retry for something that is gone", async () => {
    const queue = new TreeQueue(BOOK);
    const gone = move("one", "light", 0);
    const done = queue.run(gone.change);
    await settled();
    gone.refuse(new ApiError("not_found", "This chapter could not be found."));
    await expect(done).rejects.toThrow("could not be found");
    expect(parent(queue, "one")).toBe(BOOK.find((n) => n.id === "one")!.parentId);
    expect(queue.getSaveInfo()).toMatchObject({ phase: "idle", error: null, onRetry: undefined });
  });

  it("says unsaved while a summary is typed, and tells its listeners", () => {
    const queue = new TreeQueue(BOOK);
    const told = vi.fn();
    queue.subscribe(told);
    queue.setTyping(true);
    queue.setTyping(true);
    expect(queue.getSaveInfo().phase).toBe("unsaved");
    queue.setTyping(false);
    expect(queue.getSaveInfo().phase).toBe("idle");
    expect(told).toHaveBeenCalledTimes(2);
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

describe("editing a node", () => {
  const find = (queue: TreeQueue, id: string) => queue.getSnapshot().find((n) => n.id === id)!;
  /** Answers like the server: the whole node with the sent fields. */
  const accept = () => vi.mocked(api).mockImplementation(async (path, init) => {
    const id = path.split("/").at(-1);
    return { ...BOOK.find((n) => n.id === id), ...(init?.body as object) };
  });
  const refuse = (message = "No connection.") => vi.mocked(api).mockRejectedValueOnce(new ApiError("offline", message));
  const bodies = () => vi.mocked(api).mock.calls.map(([, init]) => init?.body);

  it("shows the edit at once, and says saved only after the server's answer", async () => {
    vi.setSystemTime("2026-12-20T10:00:00.000Z");
    accept();
    const queue = new TreeQueue(BOOK);
    expect(queue.getSaveInfo()).toMatchObject({ phase: "idle", savedAt: null });
    const done = queue.edit("one", { description: "She leaves.", notes: "Rain", status: "revising" });
    expect(find(queue, "one")).toMatchObject({ description: "She leaves.", notes: "Rain", status: "revising" });
    expect(queue.getSaveInfo()).toMatchObject({ phase: "saving", savedAt: null });
    await done;
    expect(api).toHaveBeenCalledWith("/api/nodes/one", expect.objectContaining({ method: "PATCH", keepalive: true }));
    expect(queue.getSaveInfo()).toMatchObject({ phase: "saved", savedAt: "2026-12-20T10:00:00.000Z" });
    expect(queue.getSaveInfo()).toBe(queue.getSaveInfo());
  });

  it("takes the server's wording of the edited fields and leaves newer word counts alone", async () => {
    vi.mocked(api).mockResolvedValue({ ...BOOK.find((n) => n.id === "one")!, notes: "trimmed", wordCount: 1 });
    const queue = new TreeQueue(BOOK);
    await queue.edit("one", { notes: " trimmed " });
    expect(find(queue, "one")).toMatchObject({ notes: "trimmed", wordCount: 100 });
  });

  it("rolls back a refused edit and keeps it for a retry", async () => {
    refuse();
    const queue = new TreeQueue(BOOK);
    await expect(queue.edit("one", { notes: "Rain" })).rejects.toThrow("No connection.");
    expect(find(queue, "one").notes).not.toBe("Rain");
    expect(queue.getSaveInfo()).toMatchObject({ phase: "failed", error: "No connection.", savedAt: null });

    // Another save does not hide that these words are missing.
    accept();
    await queue.edit("two", { status: "done" });
    expect(queue.getSaveInfo().phase).toBe("failed");

    queue.getSaveInfo().onRetry!();
    expect(find(queue, "one").notes).toBe("Rain");
    await settled();
    expect(queue.getSaveInfo()).toMatchObject({ phase: "saved", error: null, onRetry: undefined });
    expect(bodies().at(-1)).toEqual({ notes: "Rain" });
  });

  it("never brings old words back over newer ones with a retry", async () => {
    refuse();
    const queue = new TreeQueue(BOOK);
    queue.edit("one", { notes: "old", status: "done" }).catch(() => {});
    await settled();
    accept();
    await queue.edit("one", { notes: "new" });
    queue.getSaveInfo().onRetry!();
    await settled();
    expect(bodies().at(-1)).toEqual({ status: "done" });
    expect(find(queue, "one")).toMatchObject({ notes: "new", status: "done" });
  });

  it("forgets a refused edit when newer words for it were already waiting", async () => {
    accept();
    refuse();
    const queue = new TreeQueue(BOOK);
    queue.edit("one", { notes: "old" }).catch(() => {});
    await queue.edit("one", { notes: "new" });
    expect(queue.getSaveInfo().phase).toBe("saved");
    expect(find(queue, "one").notes).toBe("new");
  });

  it("reports other changes too, but not a tree that is only read again", async () => {
    const queue = new TreeQueue(BOOK);
    const bad = move("one", "light", 0);
    queue.run(bad.change).catch(() => {});
    await settled();
    bad.refuse(new Error("no"));
    await settled();
    await queue.run({ send: async () => BOOK, settle: (_, fresh: TreeNode[]) => fresh, reads: true });
    expect(queue.getSaveInfo()).toMatchObject({ phase: "failed", savedAt: null });

    queue.getSaveInfo().onRetry!();
    await settled();
    expect(bad.send).toHaveBeenCalledTimes(2);
    bad.answer(BOOK);
    await settled();
    expect(queue.getSaveInfo().phase).toBe("saved");
  });

  it.each(["while the first retry is on its way", "after the first retry was saved"])("adds a failed row once when it is retried twice, %s", async (when) => {
    const queue = new TreeQueue(BOOK);
    const added = { ...BOOK[0], id: "new", title: "New" };
    const add = held<TreeNode>({ settle: (tree, node) => [...tree, node] });
    queue.run(add.change).catch(() => {});
    await settled();
    add.refuse(new Error("no"));
    await settled();

    queue.getSaveInfo().onRetry!();
    await settled();
    if (when.startsWith("after")) {
      add.answer(added);
      await settled();
    }
    // The toast sends the same change again.
    const toast = queue.run(add.change);
    await settled();
    add.answer(added);
    await expect(toast).resolves.toBe(added);
    expect(add.send).toHaveBeenCalledTimes(2);
    expect(queue.getSnapshot().filter((n) => n.id === "new")).toHaveLength(1);
    expect(queue.getSaveInfo().phase).toBe("saved");
  });

  it("drops a failed edit once its node is gone", async () => {
    refuse();
    const queue = new TreeQueue(BOOK);
    queue.edit("three", { notes: "x" }).catch(() => {});
    await settled();
    await queue.run({ send: async () => null, settle: (tree) => removeNode(tree, "three") });
    expect(queue.getSaveInfo().phase).toBe("saved");
  });
});
