import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { openLocal } from "@/lib/manuscript/browser";
import { FakeIndexedDb, FakeKeyRange } from "./fake-indexeddb";
import { textOf, type } from "./fake-server";

let storage: FakeIndexedDb;
const plugIn = (next: FakeIndexedDb) => {
  storage = next;
  vi.stubGlobal("indexedDB", next);
};
const settle = async () => {
  for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve));
};

async function open() {
  const doc = new Y.Doc();
  const local = openLocal("n1", doc);
  await local.loaded;
  await settle();
  return { doc, local };
}
async function textAfterCrash() {
  plugIn(storage.crash());
  return textOf((await open()).doc);
}

beforeEach(() => {
  vi.stubGlobal("IDBKeyRange", FakeKeyRange);
  plugIn(new FakeIndexedDb());
});
afterEach(() => vi.unstubAllGlobals());

it("keeps what was typed", async () => {
  const { doc, local } = await open();
  type(doc, "hello");
  await local.written();
  expect(await textAfterCrash()).toBe("hello");
});

it("loses nothing when the page dies in the middle of fast typing", async () => {
  const { doc } = await open();
  for (let i = 0; i < 60; i++) type(doc, "x");
  expect(await textAfterCrash()).toHaveLength(60);
});

it("loses nothing when the copy is asked about while typing", async () => {
  const { doc, local } = await open();
  for (let i = 0; i < 60; i++) {
    type(doc, "x");
    await Promise.resolve();
    local.written().catch(() => {});
    await Promise.resolve();
    await Promise.resolve();
  }
  expect(await textAfterCrash()).toHaveLength(60);
});

it("has all text after one failed write, by writing the whole copy again", async () => {
  const { doc, local } = await open();
  storage.failWrites(3);
  for (const word of ["one ", "two ", "three ", "four ", "five "]) type(doc, word);
  await local.written();
  expect(await textAfterCrash()).toBe("one two three four five ");
});

it("says so while writing the whole copy fails too, and recovers when asked again", async () => {
  const { doc, local } = await open();
  storage.failWrites(1, 2);
  type(doc, "one ");
  await expect(local.written()).rejects.toThrow();
  type(doc, "two");
  await local.written();
  expect(await textAfterCrash()).toBe("one two");
});

it("does not call text stored while another call is still repairing the copy", async () => {
  const { doc, local } = await open();
  storage.failWrites(1, 2);
  type(doc, "one");
  const both = await Promise.allSettled([local.written(), local.written()]);
  expect(both.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
});

it("stops listening when closed", async () => {
  const { doc, local } = await open();
  local.close();
  await settle();
  expect(() => type(doc, "x")).not.toThrow();
});
