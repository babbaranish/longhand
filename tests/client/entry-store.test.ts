import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntryList, keepOrder } from "../../src/components/entries/entry-store";
import { clearEntryDrafts } from "../../src/lib/entry-draft";
import type { Entry } from "../../src/lib/types";

const note = (id: string, patch: Partial<Entry> = {}): Entry => ({
  id, projectId: "p1", kind: "note", title: id, body: "", data: {}, tags: [], pinned: false, nodeIds: [],
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...patch,
});
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T00:00:00.000Z`;
const ids = (list: EntryList) => list.getState().entries.map(({ id }) => id).join(" ");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function loaded(entries: Entry[], kind: Entry["kind"] = "note") {
  const server = { entries };
  const read = vi.fn(async () => server.entries);
  const list = new EntryList(kind, read);
  list.load();
  await settle();
  return { list, read, server };
}

beforeEach(clearEntryDrafts);
afterEach(clearEntryDrafts);

describe("the order of entries", () => {
  it("puts pinned first, then follows the chosen order", async () => {
    const { list } = await loaded([
      note("b", { updatedAt: day(3) }), note("a", { updatedAt: day(2), data: { category: "Sea" } }),
      note("c", { pinned: true }), note("d", { updatedAt: day(4), data: { category: "Art" } }),
    ]);
    expect(ids(list)).toBe("c d b a");
    list.sortBy("title");
    expect(ids(list)).toBe("c a b d");
    list.sortBy("category");
    expect(ids(list)).toBe("d a c b");
  });

  it("lists characters by name, with unnamed ones last", async () => {
    const { list } = await loaded([note("1", { title: "" }), note("2", { title: "zoe" }), note("3", { title: "Ada" })], "character");
    expect(ids(list)).toBe("3 2 1");
  });

  it("does not move a note that is saved while it is open, and sorts again after that", async () => {
    const { list, server } = await loaded([note("a", { updatedAt: day(3) }), note("b", { updatedAt: day(2) }), note("c")]);
    const release = list.hold();
    const changed = note("c", { body: "New words", updatedAt: day(9) });
    server.entries = [changed, ...server.entries.slice(0, 2)];
    list.follow(changed);
    await settle();
    expect(ids(list)).toBe("a b c");
    expect(list.getState().entries[2].body).toBe("New words");
    release();
    expect(ids(list)).toBe("c a b");
  });

  it("keeps the place of known entries and finds one for new ones", () => {
    const byTitle = (a: Entry, b: Entry) => a.title.localeCompare(b.title);
    const next = keepOrder([note("c"), note("a"), note("gone")], [note("a"), note("c"), note("b")], byTitle);
    expect(next.map(({ id }) => id)).toEqual(["b", "c", "a"]);
  });
});

describe("reading entries again", () => {
  it("drops an answer that was asked for before a delete", async () => {
    const { list, read, server } = await loaded([note("a"), note("b")]);
    let answer: (entries: Entry[]) => void = () => {};
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    list.refresh();
    list.remove("a");
    server.entries = [note("b")];
    answer([note("a"), note("b")]);
    await settle();
    expect(ids(list)).toBe("b");
  });

  it("reads again after a save, not after every key, and reports a kept copy once", async () => {
    const { list, read, server } = await loaded([note("a")]);
    const tell = vi.fn();
    list.onMessage(tell);
    list.follow(note("a", { title: "T" }));
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(list.getState().entries[0].title).toBe("T");

    const changed = note("a", { title: "T", updatedAt: day(5) });
    server.entries = [changed, note("x", { title: "a (other copy)" })];
    list.follow(changed);
    await settle();
    list.refresh();
    await settle();
    expect(read).toHaveBeenCalledTimes(3);
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it("says when the first read fails, keeps the entries when a later one does", async () => {
    const read = vi.fn(async () => [note("a")]).mockRejectedValueOnce(new Error("No connection"));
    const list = new EntryList("note", read);
    list.load();
    await settle();
    expect(list.getState()).toMatchObject({ loading: false, error: "No connection" });
    list.retry();
    await settle();
    expect(list.getState()).toMatchObject({ loading: false, error: null });
    read.mockRejectedValueOnce(new Error("No connection"));
    list.refresh();
    await settle();
    expect(list.getState()).toMatchObject({ error: null, entries: [{ id: "a" }] });
  });
});
