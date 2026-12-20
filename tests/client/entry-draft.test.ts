import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EntryDraft,
  clearEntryDrafts,
  hasUnsavedEntries,
  leftOverQuickNote,
  loadQuickNote,
  newOtherCopies,
  openEntryDraft,
  saveQuickNote,
  storageKey,
  type DraftDeps,
  type DraftFields,
} from "../../src/lib/entry-draft";
import type { Entry } from "../../src/lib/types";

const entry: Entry = {
  id: "e1",
  projectId: "p1",
  kind: "note",
  title: "Start",
  body: "Body",
  data: {},
  tags: [],
  pinned: false,
  nodeIds: [],
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
};

const saved = (patch: Partial<Entry>): Entry => ({ ...entry, ...patch });

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function throwingStorage() {
  const fail = () => {
    throw new Error("blocked");
  };
  return { length: 0, key: fail, getItem: fail, setItem: fail, removeItem: fail };
}

function depsWith(patch: DraftDeps["patch"], storage: DraftDeps["storage"] = memoryStorage()): DraftDeps {
  return {
    patch,
    storage,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}

/** A patch whose responses the test resolves by hand, in the order the calls were made. */
function manualPatch() {
  const calls: { body: Partial<DraftFields>; resolve: (value: Entry) => void; reject: (error: Error) => void }[] = [];
  const patch = vi.fn(
    (_id: string, body: Partial<DraftFields>) =>
      new Promise<Entry>((resolve, reject) => {
        calls.push({ body, resolve, reject });
      }),
  );
  return { patch, calls };
}

/** Lets pending promise callbacks run without moving the fake clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  clearEntryDrafts();
});

afterEach(() => {
  clearEntryDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("EntryDraft saving", () => {
  it("sends one request at a time, in the order the edits were made", async () => {
    const { patch, calls } = manualPatch();
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    draft.change("title", "First");
    const first = draft.flush();
    expect(patch).toHaveBeenCalledTimes(1);

    draft.change("body", "Second body");
    const second = draft.flush();
    expect(patch).toHaveBeenCalledTimes(1);

    calls[0].resolve(saved({ title: "First" }));
    await settle();
    expect(patch).toHaveBeenCalledTimes(2);
    expect(calls[1].body).toEqual({ body: "Second body", basedOn: entry.updatedAt });

    calls[1].resolve(saved({ title: "First", body: "Second body" }));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(draft.getState().phase).toBe("saved");
  });

  it("never lets an older response overwrite text typed while it was in flight", async () => {
    const { patch, calls } = manualPatch();
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    draft.change("title", "Older");
    void draft.flush();
    draft.change("title", "Newer");

    calls[0].resolve(saved({ title: "Older" }));
    await settle();

    expect(draft.getState().entry.title).toBe("Newer");
    expect(calls[1].body).toEqual({ title: "Newer", basedOn: entry.updatedAt });
  });

  it("retries after a failure with a growing delay and keeps the text", async () => {
    const patch = vi
      .fn<DraftDeps["patch"]>()
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValue(saved({ title: "Kept" }));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    draft.change("title", "Kept");
    await draft.flush();
    expect(draft.getState()).toMatchObject({ phase: "error", error: "Network down" });
    expect(draft.getState().entry.title).toBe("Kept");

    await vi.advanceTimersByTimeAsync(999);
    expect(patch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenLastCalledWith(entry.id, { title: "Kept", basedOn: entry.updatedAt });
    expect(draft.getState().phase).toBe("saved");
  });
});

describe("EntryDraft basedOn", () => {
  it("sends basedOn with title, body or data edits, not with tag edits", async () => {
    const patch = vi.fn<DraftDeps["patch"]>().mockResolvedValue(saved({}));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    draft.change("tags", ["idea"]);
    await draft.flush();
    expect(patch.mock.calls[0][1]).not.toHaveProperty("basedOn");

    draft.change("title", "New title");
    await draft.flush();
    expect(patch.mock.calls[1][1]).toMatchObject({ title: "New title", basedOn: entry.updatedAt });
  });

  it("sends the updatedAt of the last confirmed save next time", async () => {
    const patch = vi
      .fn<DraftDeps["patch"]>()
      .mockResolvedValueOnce(saved({ updatedAt: "2026-12-21T09:00:00.000Z" }))
      .mockResolvedValue(saved({}));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    draft.change("title", "One");
    await draft.flush();
    draft.change("body", "Two");
    await draft.flush();

    expect(patch.mock.calls[1][1]).toMatchObject({ basedOn: "2026-12-21T09:00:00.000Z" });
  });

  it("a restored draft sends the basedOn it was written with", async () => {
    const storage = memoryStorage();
    storage.setItem(
      storageKey(entry.id),
      JSON.stringify({ fields: { title: "Old edit" }, basedOn: "2026-12-01T00:00:00.000Z" }),
    );
    const patch = vi.fn<DraftDeps["patch"]>().mockResolvedValue(saved({}));

    openEntryDraft(entry, depsWith(patch, storage));
    await settle();

    expect(patch).toHaveBeenCalledWith(entry.id, { title: "Old edit", basedOn: "2026-12-01T00:00:00.000Z" });
  });
});

describe("EntryDraft during steady typing", () => {
  it("sends at least every 5 seconds even when keys never stop for long enough", async () => {
    const patch = vi.fn<DraftDeps["patch"]>().mockResolvedValue(saved({}));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch));

    for (let i = 0; i < 60; i++) {
      draft.change("title", `typed ${i}`);
      await vi.advanceTimersByTimeAsync(100);
    }

    expect(patch.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(patch.mock.calls[0][1].title).not.toBe("typed 0");
  });

  it("keeps the latest typed text in storage before anything is sent", async () => {
    const storage = memoryStorage();
    const { patch } = manualPatch();
    const draft = new EntryDraft(entry.id, entry, depsWith(patch, storage));

    for (let i = 0; i < 10; i++) {
      draft.change("title", `t${i}`);
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(300);

    expect(patch).not.toHaveBeenCalled();
    expect(JSON.parse(storage.map.get(storageKey(entry.id))!)).toMatchObject({ fields: { title: "t9" } });
  });
});

describe("other copies", () => {
  it("reports only new entries titled as other copies", () => {
    const copy = saved({ id: "e2", title: "Start (other copy)" });

    expect(newOtherCopies(new Set(["e1"]), [saved({}), copy])).toEqual([copy]);
    expect(newOtherCopies(new Set(["e1", "e2"]), [saved({}), copy])).toEqual([]);
  });
});

describe("EntryDraft storage", () => {
  it("writes unsaved fields and basedOn when a save fails, and removes the key once saved", async () => {
    const storage = memoryStorage();
    const patch = vi
      .fn<DraftDeps["patch"]>()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValue(saved({}));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch, storage));

    draft.change("body", "Unsaved body");
    await draft.flush();
    expect(JSON.parse(storage.map.get(storageKey(entry.id))!)).toEqual({
      fields: { body: "Unsaved body" },
      basedOn: entry.updatedAt,
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(draft.getState().phase).toBe("saved");
    expect(storage.map.has(storageKey(entry.id))).toBe(false);
  });

  it("writes unsaved fields when the page is hidden", () => {
    const storage = memoryStorage();
    const { patch } = manualPatch();
    const draft = new EntryDraft(entry.id, entry, depsWith(patch, storage));

    draft.change("title", "Hidden");
    draft.hide();

    expect(JSON.parse(storage.map.get(storageKey(entry.id))!)).toEqual({
      fields: { title: "Hidden" },
      basedOn: entry.updatedAt,
    });
  });

  it("keeps typing and saving when storage throws", async () => {
    const patch = vi.fn<DraftDeps["patch"]>().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(saved({}));
    const draft = new EntryDraft(entry.id, entry, depsWith(patch, throwingStorage()));

    draft.change("title", "Still typing");
    await draft.flush();
    expect(draft.getState().phase).toBe("error");

    draft.change("title", "Still typing more");
    expect(draft.getState().entry.title).toBe("Still typing more");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(draft.getState().phase).toBe("saved");
  });

  it("reloads unsaved fields from storage when the entry is opened and saves them", async () => {
    const storage = memoryStorage();
    storage.setItem(storageKey(entry.id), JSON.stringify({ fields: { title: "Recovered" } }));
    const patch = vi.fn<DraftDeps["patch"]>().mockResolvedValue(saved({ title: "Recovered" }));

    const draft = openEntryDraft(entry, depsWith(patch, storage));

    expect(draft.getState().entry.title).toBe("Recovered");
    expect(patch).toHaveBeenCalledWith(entry.id, { title: "Recovered", basedOn: entry.updatedAt });
    await settle();
    expect(storage.map.has(storageKey(entry.id))).toBe(false);
  });

  it("ignores stored values of the wrong type", () => {
    const storage = memoryStorage();
    storage.setItem(storageKey(entry.id), JSON.stringify({ fields: { pinned: "yes", tags: "not a list" } }));
    const { patch } = manualPatch();

    const draft = openEntryDraft(entry, depsWith(patch, storage));

    expect(patch).not.toHaveBeenCalled();
    expect(draft.getState().entry.pinned).toBe(false);
    expect(storage.map.has(storageKey(entry.id))).toBe(false);
  });
});

describe("open entry drafts", () => {
  it("keeps retrying after the editor unmounts, and reopening picks up the same text", async () => {
    const patch = vi
      .fn<DraftDeps["patch"]>()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValue(saved({ title: "Typed" }));
    const deps = depsWith(patch);

    const first = openEntryDraft(entry, deps);
    first.attach();
    first.change("title", "Typed");
    await first.flush();
    first.detach();

    expect(hasUnsavedEntries()).toBe(true);

    const reopened = openEntryDraft(entry, deps);
    expect(reopened).toBe(first);
    expect(reopened.getState().entry.title).toBe("Typed");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(patch).toHaveBeenLastCalledWith(entry.id, { title: "Typed", basedOn: entry.updatedAt });
    expect(hasUnsavedEntries()).toBe(false);
  });

  it("clearEntryDrafts drops drafts and stored text", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    storage.setItem(storageKey("other"), JSON.stringify({ fields: { title: "Left behind" } }));
    const { patch } = manualPatch();
    const draft = openEntryDraft(entry, depsWith(patch, storage));
    draft.change("title", "Pending");

    expect(hasUnsavedEntries()).toBe(true);
    clearEntryDrafts();

    expect(hasUnsavedEntries()).toBe(false);
    expect(storage.map.size).toBe(0);
  });
});

describe("quick note text", () => {
  it("keeps text in storage until it is sent, and hasUnsavedEntries reports it", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);

    saveQuickNote("p1", "Milk");
    expect(loadQuickNote("p1")).toBe("Milk");
    expect(hasUnsavedEntries()).toBe(true);

    saveQuickNote("p1", "");
    expect(storage.map.size).toBe(0);
    expect(hasUnsavedEntries()).toBe(false);
  });

  it("keeps text in memory when storage throws", () => {
    vi.stubGlobal("localStorage", throwingStorage());

    saveQuickNote("p2", "Eggs");
    expect(loadQuickNote("p2")).toBe("Eggs");
    expect(hasUnsavedEntries()).toBe(true);
  });

  it("clearEntryDrafts drops quick note text", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    saveQuickNote("p1", "Bread");

    clearEntryDrafts();

    expect(storage.map.size).toBe(0);
    expect(loadQuickNote("p1")).toBe("");
    expect(hasUnsavedEntries()).toBe(false);
  });

  it("keeps text typed after the sent part", () => {
    expect(leftOverQuickNote("Milk", "Milk")).toBe("");
    expect(leftOverQuickNote("Milk\nNew line", "Milk")).toBe("New line");
    expect(leftOverQuickNote("Eggs", "Milk")).toBe("Eggs");
  });
});
