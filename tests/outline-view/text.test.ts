import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copiesText, type CopyStorage } from "@/components/details/draft-copies";
import { combineSave, OutlineText } from "@/components/outline/text";
import { sendWaitingText } from "@/components/outline/useWaitingOutlineText";
import { TreeQueue } from "@/components/workspace/tree-queue";
import { removeNode } from "@/components/workspace/tree-updates";
import { IDLE } from "@/lib/save-info";
import type { TreeNode } from "@/lib/types";
import { BOOK } from "../workspace/book";

function memory(): CopyStorage {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key), keys: () => [...kept.keys()],
  };
}

const sent: Record<string, unknown>[] = [];
let online = true;
/** What another device has made of the book. */
let server = BOOK;
/** The server saves, but its answer never arrives. */
let answerLost = false;
const elsewhere = (id: string, fields: Partial<TreeNode>) => {
  server = server.map((node) => (node.id === id ? { ...node, ...fields } : node));
};
const stored = (queue: TreeQueue, id = "one") => queue.getSnapshot().find((node) => node.id === id);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  online = true;
  server = BOOK;
  answerLost = false;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (!online) throw new TypeError("offline");
    if (path === "/api/projects/book/nodes") return Response.json(server);
    const { was, ...body } = JSON.parse(String(init.body));
    const node = server.find((n) => path.endsWith(`/${n.id}`))!;
    for (const field of ["description", "notes"] as const) {
      if (was?.[field] !== undefined && ![was[field], body[field]].includes(node[field])) {
        return Response.json({ error: { code: "conflict", message: "Changed." } }, { status: 409 });
      }
    }
    sent.push(body);
    const saved: TreeNode = { ...node, ...body };
    server = server.map((n) => (n.id === saved.id ? saved : n));
    if (answerLost) throw new TypeError("offline");
    return Response.json(saved);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(storage = memory(), tree = BOOK) {
  const queue = new TreeQueue(tree);
  return { storage, queue, text: new OutlineText(queue, "book", storage) };
}

describe("outline text", () => {
  it("sends once after typing, puts the answer in the one tree and drops the copy", async () => {
    const { storage, queue, text } = setup();
    text.change("one", "description", "The");
    text.change("one", "description", "The quay");
    expect(text.typedIn("one", "description")).toBe("The quay");
    expect(text.getSaveInfo().phase).toBe("unsaved");
    expect(storage.keys()).toHaveLength(1);
    await wait(1_000);
    expect(sent).toEqual([{ description: "The quay" }]);
    expect(stored(queue)!.description).toBe("The quay");
    expect(text.typedIn("one", "description")).toBeNull();
    expect(storage.keys()).toEqual([]);
    expect(text.getSaveInfo()).toMatchObject({ phase: "saved", manual: false });
  });

  it("keeps a space at the end while the cursor is in the field", async () => {
    const { queue, text } = setup();
    text.focus("one", "notes");
    text.change("one", "notes", "Ask about ");
    await wait(1_000);
    expect(stored(queue)!.notes).toBe("Ask about");
    expect(text.typedIn("one", "notes")).toBe("Ask about ");
    text.blur("one", "notes");
    expect(text.typedIn("one", "notes")).toBeNull();
  });

  it("keeps text that could not be sent, says so without a break, and sends it later", async () => {
    const { storage, queue, text } = setup();
    online = false;
    text.change("one", "notes", "Lost?");
    await wait(1_000);
    const phases = new Set<string>();
    text.subscribe(() => phases.add(text.getSaveInfo().phase));
    await wait(5_000);
    expect([...phases]).toEqual(["failed"]);
    expect(text.typedIn("one", "notes")).toBe("Lost?");
    expect(storage.keys()).toHaveLength(1);
    online = true;
    text.getSaveInfo().onRetry!();
    await wait(0);
    expect(stored(queue)!.notes).toBe("Lost?");
    expect(text.getSaveInfo().phase).toBe("saved");
    expect(storage.keys()).toEqual([]);
  });

  it("sends what is waiting at once when the page is left", async () => {
    const { text } = setup();
    text.change("one", "notes", "Last words");
    text.flush();
    await wait(0);
    expect(sent).toEqual([{ notes: "Last words" }]);
  });

  it("sends text of an earlier visit, but asks when the server's text has changed since", async () => {
    const { storage, text } = setup();
    online = false;
    text.change("one", "notes", "From before");
    text.change("two", "notes", "Mine");
    online = true;
    server = BOOK.map((node) => (node.id === "two" ? { ...node, notes: "Theirs" } : node));
    // The page itself is an old one, from before the change on the other device.
    const next = setup(storage);
    await next.text.sendWaiting();
    await wait(0);
    expect(sent).toEqual([{ notes: "From before" }]);
    expect(next.text.conflictIn("two", "notes")).toBe("Mine");
    expect(stored(next.queue, "two")!.notes).toBe("Theirs");
    next.text.resolve("two", "notes", true);
    await wait(0);
    expect(stored(next.queue, "two")!.notes).toBe("Mine");
    expect(next.text.conflictIn("two", "notes")).toBeNull();
  });

  it("is sent when the book is opened, as soon as the server answers", async () => {
    const storage = memory();
    vi.stubGlobal("localStorage", { ...storage, get length() { return storage.keys().length; }, key: (at: number) => storage.keys()[at] });
    online = false;
    setup(storage).text.change("one", "notes", "From a closed tab");
    vi.clearAllTimers(); // The closed tab itself sends nothing any more.
    const queue = new TreeQueue(BOOK);
    const stop = sendWaitingText("book", queue);
    await wait(0);
    expect(sent).toEqual([]);
    online = true;
    await wait(10_000);
    expect(sent).toEqual([{ notes: "From a closed tab" }]);
    expect(stored(queue)!.notes).toBe("From a closed tab");
    expect(storage.keys()).toEqual([]);
    stop();
  });

  const onServer = () => server.find((node) => node.id === "one")!.notes;

  it("keeps the writer's text in the field while they type on across a conflict, and saves none of it over the other", async () => {
    const { storage, queue, text } = setup();
    elsewhere("one", { notes: "Theirs" });
    text.focus("one", "notes");
    let typed = "";
    for (const letter of "Mine, typed right across the conflict ") {
      typed += letter;
      text.change("one", "notes", typed);
      expect(text.typedIn("one", "notes")).toBe(typed);
      await wait(300);
      expect(text.typedIn("one", "notes")).toBe(typed);
      expect(onServer()).toBe("Theirs");
    }
    text.blur("one", "notes");
    await wait(10_000);
    expect(onServer()).toBe("Theirs");
    expect(text.typedIn("one", "notes")).toBe(typed);
    expect(text.otherIn("one", "notes")).toBe("Theirs");
    expect(copiesText(storage)).toContain(typed.trim());
    expect(text.getSaveInfo().phase).toBe("unsaved");
    expect(queue.getSaveInfo().phase).not.toBe("failed");

    text.resolve("one", "notes", false);
    await wait(0);
    expect(onServer()).toBe(typed.trim());
    expect(text.otherIn("one", "notes")).toBeNull();
    expect(text.getSaveInfo().phase).toBe("saved");
    expect(storage.keys()).toEqual([]);
  });

  it("puts the other window's text in the field when the writer takes it, and goes on from there", async () => {
    const { storage, text, queue } = setup();
    elsewhere("one", { notes: "Theirs" });
    text.change("one", "notes", "Mine");
    await wait(1_000);
    text.change("one", "notes", "Mine, not sent yet");
    text.resolve("one", "notes", true);
    expect(text.typedIn("one", "notes")).toBeNull();
    expect(stored(queue)!.notes).toBe("Theirs");
    await wait(10_000);
    expect(onServer()).toBe("Theirs");
    expect(storage.keys()).toEqual([]);
    text.change("one", "notes", "Theirs, and more");
    await wait(1_000);
    expect(onServer()).toBe("Theirs, and more");
  });

  it("compares with the text the writer started from, not with one read meanwhile", async () => {
    const { queue, text } = setup();
    text.change("one", "notes", "Mine");
    elsewhere("one", { notes: "Theirs" });
    void queue.run({ reads: true, send: async () => null, settle: () => server });
    await wait(1_000);
    expect(onServer()).toBe("Theirs");
    expect(text.typedIn("one", "notes")).toBe("Mine");
    expect(text.otherIn("one", "notes")).toBe("Theirs");
  });

  it("does not take its own text for someone else's when an answer got lost or is still on its way", async () => {
    const { text } = setup();
    answerLost = true;
    text.change("one", "notes", "First");
    await wait(1_000);
    answerLost = false;
    text.change("one", "notes", "First and second");
    await wait(1_000);
    text.change("one", "notes", "Third");
    text.flush();
    text.change("one", "notes", "Fourth");
    text.flush();
    await wait(3_000);
    expect(server.find((node) => node.id === "one")!.notes).toBe("Fourth");
    expect(text.conflictIn("one", "notes")).toBeNull();
  });

  it("asks again when the other window has changed the text once more before the writer chose", async () => {
    const { text } = setup();
    elsewhere("one", { notes: "Theirs" });
    text.change("one", "notes", "Mine");
    await wait(1_000);
    elsewhere("one", { notes: "Theirs again" });
    text.resolve("one", "notes", false);
    await wait(0);
    expect(onServer()).toBe("Theirs again");
    expect(text.typedIn("one", "notes")).toBe("Mine");
    expect(text.otherIn("one", "notes")).toBe("Theirs again");
  });

  it("keeps an undecided text for the next visit, also while the writer types and saves in the same field", async () => {
    const { storage, text } = setup();
    elsewhere("one", { notes: "Theirs" });
    text.change("one", "notes", "Mine");
    await wait(1_000);

    const later = setup(storage, server).text;
    // Typed before the copies were looked at, which must not write over them.
    later.change("one", "notes", "Theirs, and more");
    await wait(1_000);
    expect(onServer()).toBe("Theirs, and more");
    expect(copiesText(storage)).toContain("Mine");
    expect(later.otherIn("one", "notes")).toBeNull();
    expect(later.conflictIn("one", "notes")).toBe("Mine");

    const last = setup(storage, server).text;
    await Promise.all([last.sendWaiting(), wait(0)]);
    expect(last.conflictIn("one", "notes")).toBe("Mine");
    last.resolve("one", "notes", false);
    expect(last.conflictIn("one", "notes")).toBeNull();
    expect(storage.keys()).toEqual([]);
  });

  it("asks the server nothing when no text is waiting", async () => {
    const { text } = setup();
    online = false;
    await expect(text.sendWaiting()).resolves.toBeUndefined();
  });

  it("is named in words in the download before signing out", () => {
    const { storage, text } = setup();
    text.change("one", "notes", "Tides");
    text.change("a", "description", "Dawn");
    expect(copiesText(storage)).toBe("Notes for Chapter 1, one\nTides\n\nSummary for Scene 1, a\nDawn");
  });

  it("holds text typed into an item that was deleted, and sends it when the item is back", async () => {
    const { queue, text } = setup();
    text.change("one", "notes", "Still here");
    void queue.run({ send: async () => null, settle: (tree) => removeNode(tree, "one") });
    await wait(1_000);
    expect(sent).toEqual([]);
    void queue.run({ send: async () => null, settle: () => BOOK });
    await wait(0);
    expect(stored(queue)!.notes).toBe("Still here");
  });

  it("says saved manually only until the next save", async () => {
    const { queue, text } = setup();
    text.change("one", "notes", "By hand");
    await Promise.all([text.saveByHand(), wait(0)]);
    expect(text.getSaveInfo()).toMatchObject({ phase: "saved", manual: true });
    await wait(1_000);
    await queue.edit("one", { title: "New" });
    expect(text.getSaveInfo()).toMatchObject({ phase: "saved", manual: false });
  });
});

it("shows a failure before anything else, then what is on its way", () => {
  const saved = { ...IDLE, phase: "saved" as const, savedAt: "2026-12-20T10:00:00.000Z" };
  expect(combineSave({ ...saved, phase: "saving" }, { kind: "error", message: "No.", failing: true }, false)).toMatchObject({ phase: "failed", error: "No." });
  expect(combineSave({ ...saved, phase: "saving" }, { kind: "unsaved", failing: false }, false).phase).toBe("saving");
  expect(combineSave(saved, { kind: "unsaved", failing: false }, true)).toMatchObject({ phase: "unsaved", manual: false });
  expect(combineSave(IDLE, { kind: "saved", failing: false }, true)).toMatchObject({ phase: "saved", manual: true });
});
