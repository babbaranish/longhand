import { describe, expect, it } from "vitest";
import { copyName, DraftList, nextName, sidesOf } from "@/components/drafts/draft-list";
import { ApiError, type api } from "@/lib/api";
import type { Draft } from "@/lib/types";

const made = (id: string, name: string, isPrimary = false, day = 1): Draft => ({
  id, nodeId: "n", name, isPrimary, wordCount: 10, createdAt: `2026-01-0${day}T00:00:00.000Z`, updatedAt: `2026-01-0${day}T00:00:00.000Z`,
});
const FIRST = made("a", "First draft", true, 1);
const SECOND = made("b", "Darker", false, 2);

/** A server that answers when it is told to. */
async function start() {
  const asked: { path: string; init?: { method?: string; body?: unknown }; answer(value: unknown): Promise<void>; fail(): Promise<void> }[] = [];
  const later = () => new Promise<void>((resolve) => setTimeout(resolve));
  const server = ((path: string, init?: { method?: string; body?: unknown }) =>
    new Promise((resolve, reject) => {
      asked.push({
        path, init,
        answer: (value) => { resolve(value as never); return later(); },
        fail: () => { reject(new Error("No connection.")); return later(); },
      });
    })) as typeof api;
  const list = new DraftList("n", server);
  const seen: string[] = [];
  const names = () => list.get().drafts?.map(({ name, isPrimary }) => name + (isPrimary ? "*" : ""));
  list.subscribe(() => void seen.push(String(names())));
  await later();
  await asked[0].answer([SECOND, FIRST]);
  return { list, asked, names, later, seen };
}
const saved = (draft: Draft) => ({ draft, node: { id: "n" }, projectWordCount: 5 });

describe("a chapter's drafts", () => {
  it("lists the primary one first", async () => {
    const { names, asked } = await start();
    expect(asked[0].path).toBe("/api/nodes/n/drafts");
    expect(names()).toEqual(["First draft*", "Darker"]);
  });

  it("shows a change at once and takes back only the one that failed", async () => {
    const { list, asked, names, later } = await start();
    const rename = list.rename("b", "Brighter").catch((error: Error) => error.message);
    const primary = list.makePrimary("b");
    expect(names()).toEqual(["Brighter*", "First draft"]);
    await later();
    // One after the other, so that the server ends up with what the writer did last.
    expect(asked).toHaveLength(2);
    await asked[1].fail();
    expect(await rename).toBe("No connection.");
    expect(names()).toEqual(["Darker*", "First draft"]);
    expect(asked[2].init).toEqual({ method: "PATCH", body: { isPrimary: true } });
    await asked[2].answer(saved({ ...SECOND, isPrimary: true }));
    expect((await primary).projectWordCount).toBe(5);
    expect(names()).toEqual(["Darker*", "First draft"]);
  });

  it("deletes, and brings back the same draft", async () => {
    const { list, asked, names, later } = await start();
    const order: string[] = [];
    void list.remove("b", async () => void order.push(`sent before ${asked.length}`));
    expect(names()).toEqual(["First draft*"]);
    await later();
    expect(order).toEqual(["sent before 1"]);
    await asked[1].answer(saved(SECOND));
    expect(names()).toEqual(["First draft*"]);
    void list.putBack(SECOND);
    expect(names()).toEqual(["First draft*", "Darker"]);
    await later();
    expect(asked[2].init?.body).toEqual({ deleted: false });
    await asked[2].answer(saved(SECOND));
    expect(names()).toEqual(["First draft*", "Darker"]);
  });

  it("does not delete a draft whose last words could not be sent", async () => {
    const { list, asked, names } = await start();
    await expect(list.remove("b", () => Promise.reject(new Error("Offline.")))).rejects.toThrow("Offline.");
    expect(asked).toHaveLength(1);
    expect(names()).toEqual(["First draft*", "Darker"]);
  });

  it("shows a new draft while it is being made, then the real one", async () => {
    const { list, asked, names, later } = await start();
    const copy = list.create("Darker copy", SECOND);
    expect(names()).toEqual(["First draft*", "Darker", "Darker copy"]);
    await later();
    expect(asked[1].init?.body).toEqual({ name: "Darker copy", copyOf: "b" });
    await asked[1].answer(made("c", "Darker copy", false, 3));
    expect((await copy).id).toBe("c");
    expect(list.get().drafts?.map(({ id }) => id)).toEqual(["a", "b", "c"]);
  });

  it("says when the list did not load, and keeps the last one when a later try fails", async () => {
    const { list, asked, names, later } = await start();
    const again = list.refresh();
    await later();
    await asked[1].fail();
    await again;
    expect(names()).toEqual(["First draft*", "Darker"]);
    const empty = new DraftList("n", (() => Promise.reject(new Error())) as typeof api);
    await empty.refresh();
    expect(empty.get()).toMatchObject({ drafts: null, failed: true, gone: false });
    const gone = new DraftList("n", (() => Promise.reject(new ApiError("not_found", "Not found."))) as typeof api);
    await gone.refresh();
    expect(gone.get()).toMatchObject({ failed: true, gone: true });
  });

  it("never shows a draft that another window deleted in neither list", async () => {
    const { list, asked, later } = await start();
    void list.refreshDeleted();
    await later();
    await asked[1].answer([]);
    const lost: boolean[] = [];
    list.subscribe(() => {
      const { drafts, deleted } = list.get();
      lost.push(![...drafts!, ...deleted!].some(({ id }) => id === SECOND.id));
    });
    void list.refresh();
    await later();
    await asked[2].answer([FIRST]);
    expect(list.get().drafts).toEqual([FIRST]);
    expect(lost).not.toContain(true);
  });

  it("keeps the deleted ones for bringing back", async () => {
    const { list, asked, names, later } = await start();
    const third = made("c", "Older");
    void list.refreshDeleted();
    await later();
    expect(asked[1].path).toBe("/api/nodes/n/drafts?deleted=1");
    await asked[1].answer([third]);
    void list.remove("b");
    await later();
    await asked[2].answer(saved(SECOND));
    expect(list.get().deleted?.map(({ id }) => id)).toEqual(["b", "c"]);
    void list.putBack(SECOND);
    expect(names()).toEqual(["First draft*", "Darker"]);
    expect(list.get().deleted?.map(({ id }) => id)).toEqual(["c"]);
    await later();
    await asked[3].answer(saved(SECOND));
    expect(list.get().deleted?.map(({ id }) => id)).toEqual(["c"]);
  });

  it("names new drafts and puts the primary one on the left", () => {
    expect(nextName([FIRST])).toBe("Draft 2");
    expect(nextName([FIRST, made("b", "Draft 3")])).toBe("Draft 4");
    expect(copyName("x".repeat(200))).toHaveLength(200);
    expect(sidesOf(SECOND, FIRST)).toEqual(["a", "b"]);
    expect(sidesOf(FIRST, SECOND)).toEqual(["a", "b"]);
  });
});
