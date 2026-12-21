import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fromBase64 } from "@/lib/base64";
import { lastDays, monthStart, weekStart } from "@/lib/streak";
import { countWords, localDay } from "@/lib/words";
import { db } from "@/server/db";
import { documents, nodes, projects, user, writingDays } from "@/server/db/schema";
import { getDocument, syncDocument } from "@/server/services/documents";
import { createDraft, listDrafts, updateDraft } from "@/server/services/drafts";
import { importManuscript } from "@/server/services/imports";
import { createNode, duplicateNode, getTree, moveNode, updateNode } from "@/server/services/nodes";
import { createProject, updateProject } from "@/server/services/projects";
import { getStats } from "@/server/services/stats";
import { createVersion, listVersions, restoreVersion } from "@/server/services/versions";
import { body, client, p, stateOf, write } from "../manuscript/helpers";

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
describe.skipIf(!process.env.TEST_DATABASE_URL)("words written in a day", () => {
  const writer = randomUUID();
  const day = localDay();
  const [yesterday] = lastDays(day, 2);
  let book: string;
  let chapter: string;
  let made = 0;

  beforeAll(async () => {
    await db().insert(user).values({ id: writer, name: "Writer", email: `${writer}@test.invalid` });
  });
  beforeEach(async () => {
    await db().delete(projects).where(eq(projects.userId, writer));
    book = (await createProject(writer, { title: "Book" })).id;
    chapter = (await getTree(writer, book))[0].id;
  });
  afterAll(async () => {
    await db().delete(user).where(eq(user.id, writer));
  });

  /** A paragraph of words that are in no other paragraph. */
  const words = (n: number) => Array.from({ length: n }, () => `w${++made}`).join(" ");
  const load = async (id: string) => client(fromBase64((await getDocument(writer, id)).state));
  const send = (window: Y.Doc, id: string) =>
    syncDocument(writer, id, { update: stateOf(window), stateVector: Y.encodeStateVector(window), day });
  const add = async (n: number, id = chapter) => send(write(await load(id), p(words(n))), id);
  /**
   * Removes the first paragraph of `n` words, wherever it is. `back` puts it at the end, with what else is given: an undo
   * or a paste, which make new text of the same words.
   */
  const cut = async (n: number) => {
    const window = await load(chapter);
    const index = body(window).toArray().findIndex((block) => countWords(block.toString().replace(/<[^>]*>/g, " ")) === n);
    const block = body(window).get(index).clone() as Y.XmlElement;
    body(window).delete(index, 1);
    const { today: left } = await send(window, chapter);
    return { left, back: async (...more: Y.XmlElement[]) => (await send(write(await load(chapter), block, ...more), chapter)).today };
  };
  const newChapter = async (n: number, parentId: string | null = null) => {
    const input = { projectId: book, parentId, section: "body", kind: parentId ? "scene" : "chapter", title: "New" } as const;
    const { id } = await createNode(writer, input);
    await add(n, id);
    return id;
  };
  /** As if the book, its chapters and what was written so far were from yesterday. */
  const age = async () => {
    const before = new Date(Date.now() - 24 * 60 * 60 * 1000);
    for (const { id } of await getTree(writer, book)) {
      await db().update(nodes).set({ createdAt: before }).where(eq(nodes.id, id));
      await db().update(documents).set({ createdAt: before }).where(eq(documents.nodeId, id));
    }
    await db().update(projects).set({ createdAt: before }).where(eq(projects.id, book));
    await db().update(writingDays).set({ day: yesterday }).where(eq(writingDays.projectId, book));
  };
  const stats = (projectId: string | null = book) => getStats(writer, { projectId, today: day });
  const today = async () => (await stats()).today;
  const remove = (id: string, deleted = true) => updateNode(writer, id, { deleted });

  it("counts nothing for words that were written and deleted, in the stats and in the answer to a save", async () => {
    expect((await add(10)).today).toEqual({ project: 10, all: 10 });
    expect((await cut(10)).left).toEqual({ project: 0, all: 0 });
    const { days, ...rest } = await stats();
    expect(rest).toEqual({ today: 0, week: 0, month: 0, streak: 0 });
    expect(days.at(-1)).toEqual({ day, words: 0 });
    await add(10);
    await add(4);
    expect((await cut(10)).left).toEqual({ project: 4, all: 4 });
  });

  it("does not make a writer who cuts old text first write it all again", async () => {
    await add(1_000);
    await age();
    expect((await cut(1_000)).left).toEqual({ project: 0, all: 0 });
    expect((await add(500)).today).toEqual({ project: 500, all: 500 });
    expect((await stats()).days.slice(-2)).toEqual([{ day: yesterday, words: 1_000 }, { day, words: 500 }]);
  });

  it("reads old days with more removed than added as empty, by book, and goes on from there", async () => {
    const other = (await createProject(writer, { title: "Other" })).id;
    await db().insert(writingDays).values([
      { userId: writer, projectId: book, day, wordsAdded: 5, wordsRemoved: 50 },
      { userId: writer, projectId: other, day, wordsAdded: 30, wordsRemoved: 10 },
    ]);
    expect(await today()).toBe(0);
    expect(await stats(null)).toMatchObject({ today: 20, week: 20, month: 20, streak: 1 });
    expect((await add(7)).today).toEqual({ project: 7, all: 27 });
  });

  it("adds up weeks and months from what is left of each day", async () => {
    const row = (on: string, wordsAdded: number, wordsRemoved: number) => ({ userId: writer, projectId: book, day: on, wordsAdded, wordsRemoved });
    await db().insert(writingDays).values([
      row("2026-12-16", 100, 40), row("2026-12-15", 10, 90), row("2026-12-14", 20, 0), row("2026-12-02", 50, 25), row("2026-11-30", 70, 0),
    ]);
    expect([weekStart("2026-12-16"), monthStart("2026-12-16")]).toEqual(["2026-12-14", "2026-12-01"]);
    // The day in between has no words left, but the writer did write on it.
    expect(await getStats(writer, { projectId: book, today: "2026-12-16" })).toMatchObject({ today: 60, week: 80, month: 105, streak: 3 });
  });

  it("keeps a streak through past days that ended with fewer words, but needs words that are left today", async () => {
    const [before] = lastDays(day, 3);
    await db().insert(writingDays).values([
      { userId: writer, projectId: book, day: before, wordsAdded: 20, wordsRemoved: 0 },
      { userId: writer, projectId: book, day: yesterday, wordsAdded: 500, wordsRemoved: 600 },
    ]);
    await add(10);
    const written = await stats();
    expect([written.streak, written.days.at(-2)!.words]).toEqual([3, 0]);
    await cut(10);
    expect((await stats()).streak).toBe(2);
    await db().delete(writingDays).where(eq(writingDays.day, yesterday));
    // Written and deleted again today: that starts none.
    expect((await stats()).streak).toBe(0);
  });

  it("takes a chapter made today off the day with its scenes, and puts it back", async () => {
    await add(5);
    const id = await newChapter(20);
    await newChapter(30, id);
    expect(await today()).toBe(55);
    await remove(id);
    expect(await today()).toBe(5);
    await remove(id, false);
    expect(await today()).toBe(55);
  });

  it("leaves today alone when an older chapter is deleted or restored, and yesterday always", async () => {
    await add(40);
    await age();
    const id = await newChapter(8);
    for (const deleted of [true, false]) {
      await remove(chapter, deleted);
      expect((await stats()).days.slice(-2)).toEqual([{ day: yesterday, words: 40 }, { day, words: 8 }]);
    }
    await remove(id);
    expect((await stats()).days.slice(-2)).toEqual([{ day: yesterday, words: 40 }, { day, words: 0 }]);
  });

  it("takes the writer's day from their own clock", async () => {
    const id = await newChapter(10);
    const now = new Date();
    const utc = now.toISOString().slice(0, 10);
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const left = async () => (await getStats(writer, { projectId: book, today: utc })).today;
    await db().update(writingDays).set({ day: utc }).where(eq(writingDays.projectId, book));
    await db().update(documents).set({ createdAt: new Date(now.getTime() - 30 * 60_000) }).where(eq(documents.id, id));
    // Made half an hour ago: yesterday for a writer whose midnight was ten minutes ago, today when it was an hour ago.
    await updateNode(writer, id, { deleted: true }, minutes - 10);
    await updateNode(writer, id, { deleted: false }, minutes - 10);
    expect(await left()).toBe(10);
    await updateNode(writer, id, { deleted: true }, minutes - 60);
    expect(await left()).toBe(0);
  });

  it("does not count copied text, and takes off only what was added to a copy", async () => {
    await add(100);
    const copy = (await duplicateNode(writer, chapter)).find((node) => node.id !== chapter)!.id;
    expect(await today()).toBe(100);
    await remove(copy);
    await remove(copy, false);
    expect(await today()).toBe(100);
    await add(10, copy);
    expect(await today()).toBe(110);
    await remove(copy);
    expect(await today()).toBe(100);
    await remove(copy, false);
    expect(await today()).toBe(110);
  });

  it("does the same for drafts, and does not mind which one is primary or where the chapter is", async () => {
    await add(10);
    const blank = await createDraft(writer, chapter, { name: "Blank" });
    const copy = await createDraft(writer, chapter, { name: "Copy", copyOf: chapter });
    await add(5, blank.id);
    await add(3, copy.id);
    expect(await today()).toBe(18);
    await updateDraft(writer, copy.id, { deleted: true });
    expect(await today()).toBe(15);
    await updateDraft(writer, blank.id, { isPrimary: true });
    await moveNode(writer, chapter, { parentId: null, section: "body", index: 0 });
    expect(await today()).toBe(15);
    // With the chapter go the drafts that are left in it.
    await remove(chapter);
    expect(await today()).toBe(0);
    await remove(chapter, false);
    await updateDraft(writer, copy.id, { deleted: false });
    expect(await today()).toBe(18);
    expect(await listDrafts(writer, chapter)).toHaveLength(3);
  });

  it("does not count old text that comes back, from a version, an undo or being moved", async () => {
    await add(300);
    await add(50);
    await createVersion(writer, chapter, "All of it");
    await age();
    const { left, back } = await cut(300);
    expect([left.project, (await back()).project]).toEqual([0, 0]);

    await add(6);
    await cut(300);
    expect(await today()).toBe(0);
    await restoreVersion(writer, (await listVersions(writer, chapter)).find((version) => version.name === "All of it")!.id, day);
    expect((await getDocument(writer, chapter)).wordCount).toBe(350);
    // The six new words are not in that version.
    expect(await today()).toBe(0);
  });

  describe("with old text cut and brought back", () => {
    beforeEach(async () => {
      await add(300);
      await age();
    });

    it("does not bring back today's words that stay deleted", async () => {
      await add(500);
      await cut(500);
      const { left, back } = await cut(300);
      expect([left.project, await back()]).toEqual([0, { project: 0, all: 0 }]);
    });

    it("keeps a trim when an old paragraph is moved, also when new words come in the same save", async () => {
      await add(100);
      await add(100);
      await cut(100);
      const moved = await cut(300);
      expect([moved.left.project, (await moved.back()).project]).toEqual([0, 100]);
      const again = await cut(300);
      expect([again.left.project, (await again.back(p(words(50)))).project]).toEqual([0, 150]);
    });

    it("keeps the cut when a chapter made today is deleted and brought back", async () => {
      const id = await newChapter(500);
      await cut(300);
      expect(await today()).toBe(200);
      await remove(id);
      expect(await today()).toBe(0);
      await remove(id, false);
      expect(await today()).toBe(200);
    });

    it("forgives the cut when new words are written, also when it is the first change of the day", async () => {
      expect((await cut(300)).left.project).toBe(0);
      expect((await add(500)).today.project).toBe(500);
      await cut(500);
      expect(await today()).toBe(0);
    });
  });

  it("gives today's own words back when their deletion is undone", async () => {
    await add(40);
    await createVersion(writer, chapter, "Kept");
    const { left, back } = await cut(40);
    expect([left.project, (await back()).project]).toEqual([0, 40]);
  });

  it("takes a book made today off the day, once, and leaves an older or imported one alone", async () => {
    await add(12);
    await updateProject(writer, book, { deleted: true });
    await updateProject(writer, book, { deleted: true });
    expect(await stats(null)).toMatchObject({ today: 0, streak: 0 });
    await updateProject(writer, book, { deleted: false });
    expect(await stats(null)).toMatchObject({ today: 12, streak: 1 });

    await age();
    await add(7);
    await updateProject(writer, book, { deleted: true });
    expect((await stats(null)).days.slice(-2)).toEqual([{ day: yesterday, words: 12 }, { day, words: 7 }]);

    const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: words(90) }] }] };
    const imported = await importManuscript(writer, Buffer.from(JSON.stringify({ title: "Imported", chapters: [{ title: "One", content }] })));
    const [first] = await getTree(writer, imported.id);
    await add(4, first.id);
    expect((await stats(null)).today).toBe(11);
    await updateProject(writer, imported.id, { deleted: true });
    expect((await stats(null)).today).toBe(7);
  });
});
