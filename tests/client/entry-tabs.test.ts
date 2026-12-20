import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftDeps, DraftPatch } from "../../src/lib/entry-draft";
import type { Entry } from "../../src/lib/types";

const START = "2026-12-20T00:00:00.000Z";
const tides: Entry = {
  id: "e1", projectId: "p1", kind: "note", title: "Tides", body: "Start.", data: {}, tags: [], pinned: false, nodeIds: [],
  createdAt: START, updatedAt: START,
};

const stored = new Map<string, string>();
const storage = {
  get length() {
    return stored.size;
  },
  key: (at: number) => [...stored.keys()][at] ?? null,
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};

/** Web Locks for tabs that share this test. A closed tab lets go of its locks. */
let held = new Map<string, Promise<unknown>>();
const locks = {
  async request(name: string, options: unknown, run?: (lock: object | null) => unknown) {
    const take = run ?? (options as (lock: object | null) => unknown);
    await null;
    if (held.has(name)) return take(null);
    const result = Promise.resolve(take({ name }));
    held.set(name, result);
    return result.finally(() => held.get(name) === result && held.delete(name));
  },
};

/** Keeps the text it replaces when an edit was based on an older one, as updateEntry does. */
let server: Entry;
let copies: string[];
let offline: boolean;
const save = vi.fn(async (_id: string, { basedOn, ...patch }: DraftPatch) => {
  if (offline) throw new Error("Offline");
  if (basedOn !== server.updatedAt && patch.body !== undefined && patch.body !== server.body) copies.push(server.body);
  server = { ...server, ...patch, updatedAt: new Date(Date.parse(server.updatedAt) + 60_000).toISOString() };
  return server;
});

/** A browser tab: its own copy of the module, with the storage and locks all tabs share. */
async function openTab() {
  vi.resetModules();
  const tab = await import("../../src/lib/entry-draft");
  let open = true;
  const deps: DraftDeps = {
    ...tab.defaultDraftDeps(),
    storage,
    patch: save,
    setTimer: (run, ms) => setTimeout(() => open && run(), ms),
  };
  return {
    ...tab,
    note: (entry = server) => tab.openEntryDraft(entry, deps),
    /** Opens the "New note" box and returns the text in it once other tabs' copies were looked at. */
    async box(busy = () => false) {
      let text = tab.loadQuickNote("p1");
      await tab.collectQuickNotes("p1", busy, (found) => (text = found));
      return text;
    },
    close() {
      open = false;
      for (const name of held.keys()) if (tab.storageKey("e1").endsWith(name.replace("longhand:tab", ""))) held.delete(name);
    },
  };
}
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const texts = () => [server.body, ...copies];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { locks });
  vi.stubGlobal("localStorage", storage);
  stored.clear();
  held = new Map();
  server = tides;
  copies = [];
  offline = false;
  save.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the same note in two tabs", () => {
  it("keeps words of a tab closed before they were sent, when the other tab saves", async () => {
    const [a, b] = [await openTab(), await openTab()];
    const [inA, inB] = [a.note(), b.note()];
    inA.attach();
    inB.attach();
    inA.change("body", "Typed in A.");
    inA.hide();
    await wait();
    a.close();

    inB.change("body", "Typed in B.");
    await wait(600);
    expect(server.body).toBe("Typed in B.");
    expect([...stored.values()].join()).toContain("Typed in A.");
    expect(b.hasUnsavedEntries()).toBe(true);

    inB.detach();
    expect(b.entryNeedsAttention("e1")).toBe(true);
    const again = b.note();
    await wait();
    expect(again.getState().entry.body).toBe("Typed in A.");
    expect(save).toHaveBeenLastCalledWith("e1", { body: "Typed in A.", basedOn: START });
    expect(texts()).toEqual(["Typed in A.", "Typed in B."]);
    expect(stored.size).toBe(0);
    expect(held.size).toBe(1);
  });

  it("does not send or remove the words of a tab that is still open", async () => {
    const [a, b] = [await openTab(), await openTab()];
    const inA = a.note();
    inA.change("body", "Typed in A.");
    inA.hide();

    const inB = b.note();
    await wait();
    expect(inB.getState().entry.body).toBe("Start.");
    expect(save).not.toHaveBeenCalled();
    inB.change("title", "Tide tables");
    await b.note().flush();
    expect([...stored.values()].join()).toContain("Typed in A.");

    await wait(600);
    expect(server.body).toBe("Typed in A.");
    expect(stored.size).toBe(0);
  });

  it("sends what several closed tabs left, one after the other, and loses none of it", async () => {
    offline = true;
    for (const body of ["One.", "Two."]) {
      const tab = await openTab();
      tab.note(tides).change("body", body);
      await wait(700);
      tab.close();
    }
    expect(stored.size).toBe(2);

    offline = false;
    (await openTab()).note();
    await wait();
    expect(texts()).toEqual(["Two.", "One."]);
    expect(stored.size).toBe(0);
  });

  it("keeps a copy it took over until the server has it, and no second tab sends it meanwhile", async () => {
    const a = await openTab();
    a.note().change("body", "Typed in A.");
    await wait(300);
    a.close();

    offline = true;
    const [b, c] = [await openTab(), await openTab()];
    b.note();
    await wait();
    expect(stored.size).toBe(1);
    const inC = c.note();
    await wait();
    expect(inC.getState().entry.body).toBe("Start.");
    expect(save).toHaveBeenCalledTimes(1);

    // The tab that took it over closes as well, still offline.
    held.clear();
    b.close();
    offline = false;
    (await openTab()).note();
    await wait();
    expect(texts()).toEqual(["Typed in A."]);
    expect(stored.size).toBe(0);
  });

  it("leaves a copy for the next time when the writer is already typing", async () => {
    const a = await openTab();
    a.note().change("body", "Typed in A.");
    await wait(300);
    a.close();

    const b = await openTab();
    const inB = b.note();
    inB.change("body", "Typed in B.");
    await wait(600);
    expect(inB.getState().entry.body).toBe("Typed in B.");
    expect(stored.size).toBe(1);
    b.note();
    await wait();
    expect(texts()).toEqual(["Typed in A.", "Typed in B."]);
  });

  it("still reads the one copy that all tabs shared before", async () => {
    const tab = await openTab();
    stored.set(tab.sharedStorageKey("e1"), JSON.stringify({ fields: { body: "From before." }, basedOn: START }));
    expect(tab.entryNeedsAttention("e1")).toBe(true);
    tab.note();
    await wait();
    expect(server.body).toBe("From before.");
    expect(stored.size).toBe(0);
  });
});

describe("the box for a new note in two tabs", () => {
  it("offers what a closed tab left, after the other tab added and emptied its own", async () => {
    const [a, b] = [await openTab(), await openTab()];
    a.saveQuickNote("p1", "Thought in A");
    await wait();
    b.saveQuickNote("p1", "Thought in B");
    await wait();
    a.close();
    b.saveQuickNote("p1", "");

    expect(b.hasUnsavedEntries()).toBe(true);
    expect(await b.box()).toBe("Thought in A");
    // Now it is this tab's own, so adding it as a note empties the box for good.
    expect(b.loadQuickNote("p1")).toBe("Thought in A");
    b.saveQuickNote("p1", "");
    expect(stored.size).toBe(0);
  });

  it("leaves the text of an open tab where it is", async () => {
    const [a, b] = [await openTab(), await openTab()];
    a.saveQuickNote("p1", "Thought in A");
    await wait();
    expect(await b.box()).toBe("");
    b.saveQuickNote("p1", "Thought in B");
    b.saveQuickNote("p1", "");
    expect([...stored.values()]).toEqual(["Thought in A"]);
  });

  it("adds all leftovers to the text already there, also the copy tabs shared before", async () => {
    const a = await openTab();
    a.saveQuickNote("p1", "From A");
    await wait();
    a.close();
    stored.set(a.sharedQuickNoteKey("p1"), "From before");
    stored.set(a.sharedQuickNoteKey("p2"), "Another book");
    const b = await openTab();
    b.saveQuickNote("p1", "From B");
    expect(await b.box()).toBe("From B\n\nFrom A\n\nFrom before");
    expect([...stored.values()].sort()).toEqual(["Another book", "From B\n\nFrom A\n\nFrom before"]);
  });

  it("drops nothing while the writer types or when storage is full", async () => {
    const a = await openTab();
    a.saveQuickNote("p1", "From A");
    await wait();
    a.close();
    const b = await openTab();
    expect(await b.box(() => true)).toBe("");
    const full = vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(await b.box()).toBe("");
    full.mockRestore();
    expect(await b.box()).toBe("From A");
  });
});
