import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import {
  assets, documents, documentVersions, entries, goals, links, nodes, preferences, projects, user, writingDays,
} from "@/server/db/schema";
import { emptyState, toJSON, toPlainText } from "@/server/manuscript/yjs";
import { downloadBackup } from "@/server/portable/download";
import { transferFolder } from "@/server/portable/folder";
import { Backup } from "@/server/portable/read";
import { checkText, readText, toState } from "@/server/portable/text";
import { buildBackup } from "@/server/portable/write";
import { assetPath, createAsset } from "@/server/services/assets";
import {
  cancelImport, confirmImport, importManuscript, previewImport, receivePart, startImport, startImportFromFile,
} from "@/server/services/imports";
import { countWords } from "@/lib/words";
import { DEFAULT_PREFERENCES, type ImportMode, type Preferences } from "@/lib/types";
import { docOf, json, pack, paragraph, save, smallBook, storedState, unpack } from "../portable/pack";

/** What a test makes happen in the middle of an import. */
const during = vi.hoisted(() => ({ rm: null as ((path: string) => void) | null, image: null as (() => Promise<void>) | null }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, rm: async (...args: Parameters<typeof fs.rm>) => (during.rm?.(String(args[0])), fs.rm(...args)) };
});
vi.mock("@/server/services/assets", async (original) => {
  const assets = await original<typeof import("@/server/services/assets")>();
  return { ...assets, processSavedImage: async (bytes: Uint8Array) => (await during.image?.(), assets.processSavedImage(bytes)) };
});

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Longhand files", () => {
  const users: string[] = [];
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "longhand-imports-"));
    process.env.DATA_DIR = dataDir;
  });
  afterAll(async () => {
    await db().delete(user).where(inArray(user.id, users));
    await rm(dataDir, { recursive: true, force: true });
  });

  afterEach(() => {
    Object.assign(during, { rm: null, image: null });
    vi.restoreAllMocks();
  });

  async function writer() {
    const id = randomUUID();
    users.push(id);
    await db().insert(user).values({ id, name: "Writer", email: `${id}@test.invalid` });
    return id;
  }

  const text = (content: unknown, comments: Parameters<typeof toState>[1] = []) => {
    const state = toState(checkText(content, (id) => id), comments);
    const plainText = toPlainText(state);
    return { state, plainText, wordCount: countWords(plainText) };
  };
  const picture = async (userId: string, background: string) =>
    (await createAsset(userId, { projectId: null, bytes: await sharp({ create: { width: 40, height: 30, channels: 3, background } }).png().toBuffer() })).id;

  /** A book with one of everything, straight into the tables so that it does not depend on other services. */
  async function richBook(userId: string) {
    const [cover, portrait, inText, inVersion] = await Promise.all(["#111", "#822", "#282", "#228"].map((colour) => picture(userId, colour)));
    const then = new Date("2026-11-01T08:30:00.123Z");
    const [book] = await db()
      .insert(projects)
      .values({
        userId, title: "The Long Road", subtitle: "A novel", description: "About", synopsis: "It starts.", type: "novella", genre: "Fantasy",
        status: "drafting", cloth: "plum", targetWords: 80_000, coverAssetId: cover, frontMatter: { author: "A. Writer", dedication: "For you\n\nand you" },
        createdAt: then, lastOpenedAt: then,
      })
      .returning();
    const node = (fields: Partial<typeof nodes.$inferInsert>) => ({
      id: randomUUID() as string, projectId: book.id, section: "body" as const, kind: "chapter" as const, position: 0, createdAt: then, ...fields,
    });
    const act = node({ kind: "act", title: "Act I", description: "Beginning" });
    const one = node({ parentId: act.id, title: "One", description: "They meet", notes: "Make it rain", status: "done" });
    const scene = node({ parentId: one.id, kind: "scene", title: "The inn" });
    const plot = node({ parentId: one.id, kind: "plot", title: "The letter", description: "It is found" });
    const gone = node({ parentId: act.id, title: "Cut chapter", position: 1, deletedAt: then });
    const part = node({ kind: "part", title: "Part 2", position: 1 });
    const page = node({ kind: "page", section: "front", title: "Map" });
    const blank = node({ parentId: part.id, title: "Blank" });
    await db().insert(nodes).values([act, part, page]);
    await db().insert(nodes).values([one, gone, blank]);
    await db().insert(nodes).values([scene, plot]);

    const comment = { id: randomUUID(), text: "Is this true?", quote: "cold", createdAt: then.toISOString(), resolvedAt: null };
    const first = text(
      docOf(
        { type: "heading", attrs: { level: 2, textAlign: "center" }, content: [{ type: "text", text: "Night" }] },
        {
          type: "paragraph",
          attrs: { textAlign: "right" },
          content: [
            { type: "text", text: "It was " },
            { type: "text", text: "cold", marks: [{ type: "bold" }, { type: "comment", attrs: { id: comment.id } }] },
            { type: "text", text: " out", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
          ],
        },
        { type: "image", attrs: { assetId: inText, alt: "The inn" } },
      ),
      [comment],
    );
    const second = text(docOf(paragraph("Another way to tell it")));
    const other = randomUUID();
    await db().insert(documents).values([
      { id: one.id, nodeId: one.id, isPrimary: true, name: "First draft", ...first, createdAt: then },
      { id: other, nodeId: one.id, name: "Darker", ...second, createdAt: then },
      { id: scene.id, nodeId: scene.id, isPrimary: true, ...text(docOf(paragraph("Four words are here"))) },
      { id: gone.id, nodeId: gone.id, isPrimary: true, ...text(docOf(paragraph("Cut words"))) },
      { id: page.id, nodeId: page.id, isPrimary: true, ...text(docOf(paragraph("North"))) },
      { id: blank.id, nodeId: blank.id, isPrimary: true, state: emptyState() },
    ]);
    const old = text(docOf(paragraph("It was warm"), { type: "image", attrs: { assetId: inVersion, alt: "" } }), [comment]);
    await db().insert(documentVersions).values([
      { documentId: one.id, kind: "named", name: "Before the cut", state: old.state, wordCount: old.wordCount, createdAt: then },
      { documentId: other, kind: "auto", state: second.state, wordCount: second.wordCount, createdAt: then },
    ]);
    for (const { id, words } of [{ id: one.id, words: first.wordCount }, { id: scene.id, words: 4 }, { id: gone.id, words: 2 }, { id: page.id, words: 1 }]) {
      await db().update(nodes).set({ wordCount: words }).where(eq(nodes.id, id));
    }
    await db().update(projects).set({ wordCount: first.wordCount + 5 }).where(eq(projects.id, book.id));

    const [person] = await db()
      .insert(entries)
      .values([
        { userId, projectId: book.id, kind: "character", title: "Mira", data: { age: "30", portraitAssetId: portrait }, tags: ["lead"], pinned: true },
        { userId, projectId: book.id, kind: "note", title: "Old idea", body: "Gone", deletedAt: then },
      ])
      .returning();
    await db().insert(links).values([{ entryId: person.id, nodeId: one.id }, { entryId: person.id, nodeId: gone.id }]);
    await db().insert(goals).values([
      { userId, projectId: book.id, kind: "book", dueOn: "2027-06-01" },
      { userId, projectId: book.id, nodeId: one.id, kind: "chapter", targetWords: 3_000, completedAt: then },
      { userId, projectId: book.id, kind: "daily", targetWords: 300, pausedAt: then },
    ]);
    await db().insert(writingDays).values([
      { userId, projectId: book.id, day: "2026-11-01", wordsAdded: 120, wordsRemoved: 10 },
      { userId, projectId: book.id, day: "2026-11-02", wordsAdded: 30 },
    ]);
    return book.id;
  }

  /** Everything about a book that a copy must share, with names in place of ids. */
  async function portrait(userId: string, projectId: string) {
    const [project] = await db().select().from(projects).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
    const tree = await db().select().from(nodes).where(eq(nodes.projectId, projectId)).orderBy(asc(nodes.title));
    const titles = new Map(tree.map((node) => [node.id, node.title]));
    const hashes = new Map<string, string>();
    for (const asset of await db().select().from(assets).where(eq(assets.userId, userId))) {
      hashes.set(asset.id, createHash("sha256").update(await readFile(assetPath(asset.id))).digest("hex"));
    }
    const named = (value: unknown) =>
      JSON.parse(JSON.stringify(value ?? null).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => hashes.get(id) ?? titles.get(id) ?? id));
    /** A blank paragraph can be stored with an empty list of words or without one. */
    const words = (state: Uint8Array) => JSON.parse(JSON.stringify(toJSON(state)), (key, value) => (key === "content" && value.length === 0 ? undefined : value));
    const textOf = (state: Uint8Array) => named({ json: words(state), comments: readText(state, () => true).comments });
    const drafts = await db()
      .select({ draft: documents })
      .from(documents)
      .innerJoin(nodes, eq(nodes.id, documents.nodeId))
      .where(eq(nodes.projectId, projectId));
    const versions = await db()
      .select({ version: documentVersions, nodeId: documents.nodeId, draft: documents.name })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .innerJoin(nodes, eq(nodes.id, documents.nodeId))
      .where(eq(nodes.projectId, projectId));
    const people = await db().select().from(entries).where(eq(entries.projectId, projectId)).orderBy(asc(entries.title));
    const linked = await db().select({ entryId: links.entryId, nodeId: links.nodeId }).from(links).where(inArray(links.entryId, people.map((one) => one.id)));
    const aims = await db().select().from(goals).where(eq(goals.projectId, projectId)).orderBy(asc(goals.kind));
    const bySort = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    const without = (row: object, ...keys: string[]) => named(Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key))));
    return {
      project: without(project, "id", "sourceId", "userId"),
      nodes: tree.map((node) => without(node, "id", "projectId")),
      drafts: drafts
        .map(({ draft }) => ({ ...without(draft, "id", "state", "revision"), ...textOf(draft.state), first: draft.id === draft.nodeId }))
        .sort(bySort),
      versions: versions
        .map(({ version, nodeId, draft }) => ({ ...without({ ...version, nodeId, draft }, "id", "documentId", "state"), ...textOf(version.state) }))
        .sort(bySort),
      entries: people.map((entry) => ({
        ...without(entry, "id", "projectId", "userId"),
        links: linked.filter((link) => link.entryId === entry.id).map((link) => titles.get(link.nodeId)).sort(),
      })),
      goals: aims.map((goal) => without(goal, "id", "projectId", "userId")),
    };
  }

  const daysOf = (projectId: string) =>
    db()
      .select({ day: writingDays.day, added: writingDays.wordsAdded, removed: writingDays.wordsRemoved })
      .from(writingDays)
      .where(eq(writingDays.projectId, projectId))
      .orderBy(asc(writingDays.day));
  const projectOf = async (id: string) => (await db().select().from(projects).where(eq(projects.id, id)))[0];
  const filesIn = async (folder: string) => (existsSync(folder) ? (await readdir(folder, { recursive: true })).filter((name) => /\.\w+$/.test(name)).sort() : []);
  /** All that a refused import could leave behind. */
  const traces = async (userId: string) => ({
    projects: await db().$count(projects, eq(projects.userId, userId)),
    entries: await db().$count(entries, eq(entries.userId, userId)),
    assets: await db().$count(assets, eq(assets.userId, userId)),
    images: await filesIn(join(dataDir, "assets")),
    transfers: await filesIn(await transferFolder(userId)),
  });

  async function backup(userId: string, projectId: string | null) {
    const made = await buildBackup(userId, { projectId });
    const bytes = new Uint8Array(await readFile(made.path));
    expect(made.bytes).toBe(bytes.length);
    expect(made.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    await rm(made.path);
    return { ...made, zip: bytes };
  }
  async function upload(userId: string, zip: Uint8Array) {
    const { id } = await startImport(userId, zip.length);
    expect(await receivePart(userId, id, 0, zip)).toEqual({ received: zip.length });
    return id;
  }
  async function add(userId: string, zip: Uint8Array, sourceId: string, mode: ImportMode = "copy") {
    const { projectIds } = await confirmImport(userId, await upload(userId, zip), { books: [{ sourceId, mode }], looseEntries: false });
    return projectIds[0];
  }

  it("brings a rich book to another account exactly as it was", async () => {
    const [from, to] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const { zip, name } = await backup(from, bookId);
    expect(name).toMatch(/^The Long Road \d{4}-\d\d-\d\d\.longhand$/);

    const id = await upload(to, zip);
    expect(await previewImport(to, id)).toMatchObject({
      id,
      books: [{ sourceId: bookId, title: "The Long Road", words: (await projectOf(bookId)).wordCount, chapters: 2, existing: null }],
      looseEntries: 0,
    });
    const { projectIds } = await confirmImport(to, id, { books: [{ sourceId: bookId, mode: "copy" }], looseEntries: false });
    expect(await portrait(to, projectIds[0])).toEqual(await portrait(from, bookId));
    expect(await daysOf(projectIds[0])).toEqual(await daysOf(bookId));
    expect((await projectOf(projectIds[0])).sourceId).toBe(bookId);
    expect((await traces(to)).transfers).toEqual([]);
    expect(await db().$count(assets, and(eq(assets.userId, to), eq(assets.projectId, projectIds[0])))).toBe(4);
    await expect(previewImport(to, id)).rejects.toMatchObject({ code: "not_found" });

    // A copy of the copy still knows where the book came from.
    const again = await backup(to, projectIds[0]);
    const third = await add(from, again.zip, projectIds[0]);
    expect(await projectOf(third)).toMatchObject({ sourceId: bookId, title: "The Long Road (imported)" });
    expect(await daysOf(third)).toEqual([]);
  });

  it("adds a second copy beside the first, without counting its days twice", async () => {
    const me = await writer();
    const bookId = await richBook(me);
    const { zip } = await backup(me, bookId);
    const before = await portrait(me, bookId);
    const copy = await add(me, zip, bookId);
    expect((await projectOf(copy)).title).toBe("The Long Road (imported)");
    expect(await daysOf(copy)).toEqual([]);
    expect(await portrait(me, bookId)).toEqual(before);
    expect((await portrait(me, copy)).drafts).toEqual(before.drafts);
  });

  it("replaces a book by moving the old one to Deleted and its days to the new one", async () => {
    const me = await writer();
    const bookId = await richBook(me);
    const { zip } = await backup(me, bookId);
    await db().insert(writingDays).values({ userId: me, projectId: bookId, day: "2026-11-03", wordsAdded: 7 });
    const id = await upload(me, zip);
    expect((await previewImport(me, id)).books[0].existing).toMatchObject({ id: bookId, deleted: false });
    const [next] = (await confirmImport(me, id, { books: [{ sourceId: bookId, mode: "replace" }], looseEntries: false })).projectIds;
    expect(await projectOf(next)).toMatchObject({ title: "The Long Road", deletedAt: null });
    expect((await projectOf(bookId)).deletedAt).not.toBeNull();
    expect((await daysOf(next)).map((row) => row.added)).toEqual([120, 30, 7]);
    expect(await daysOf(bookId)).toEqual([]);
    // Its text is still there, so it can be brought back.
    expect((await portrait(me, bookId)).drafts).toEqual((await portrait(me, next)).drafts);
  });

  it("replaces several books without holding up saves to the old ones while it works", async () => {
    const me = await writer();
    const old = [await richBook(me), await richBook(me)];
    const rename = (titles: string[]) => Promise.all(titles.map((title, i) => db().update(projects).set({ title }).where(eq(projects.id, old[i]))));
    await rename(["One", "Two"]);
    const { zip } = await backup(me, null);
    // Another book that goes away now has the title that the file gives to the second one.
    await rename(["Two", "Three"]);

    const locked: boolean[] = [];
    during.image = async () => {
      for (const id of old) {
        const free = await db()
          .transaction((tx) => tx.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).for("update", { noWait: true }))
          .then(() => true, () => false);
        locked.push(!free);
      }
    };
    const id = await upload(me, zip);
    const { projectIds } = await confirmImport(me, id, { books: old.map((sourceId) => ({ sourceId, mode: "replace" })), looseEntries: true });
    expect(locked).toEqual(Array(16).fill(false));
    expect(await Promise.all(projectIds.map(async (one) => (await projectOf(one)).title))).toEqual(["One", "Two"]);
    for (const [i, one] of old.entries()) {
      expect((await projectOf(one)).deletedAt).not.toBeNull();
      expect(await daysOf(one)).toEqual([]);
      expect((await daysOf(projectIds[i])).map((row) => row.added)).toEqual([120, 30]);
    }
  });

  it("keeps the new books and their images when the upload cannot be closed or cleared away", async () => {
    const [from, me] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const { zip } = await backup(from, bookId);
    const id = await upload(me, zip);
    let refused = 0;
    const open = Backup.open;
    vi.spyOn(Backup, "open").mockImplementationOnce(async (path) => {
      const opened = await open(path);
      const { close } = opened;
      opened.close = () => close().then(() => Promise.reject(new Error("EIO")));
      return opened;
    });
    during.rm = (path) => {
      if (!path.endsWith(".reading")) return;
      refused++;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    const { projectIds } = await confirmImport(me, id, { books: [{ sourceId: bookId, mode: "copy" }], looseEntries: false });
    expect(refused).toBe(1);
    // Reads every image from the disk.
    expect(await portrait(me, projectIds[0])).toEqual(await portrait(from, bookId));
  });

  describe("when the answer to the commit gets lost", () => {
    const lost = () => new Error("Connection terminated unexpectedly");
    type Run = ReturnType<typeof db>["transaction"];
    const start = async () => {
      const [from, me] = [await writer(), await writer()];
      const bookId = await richBook(from);
      const { zip } = await backup(from, bookId);
      const before = await traces(me);
      const id = await upload(me, zip);
      const run = db().transaction.bind(db()) as Run;
      return { from, me, bookId, id, run, before, choice: { books: [{ sourceId: bookId, mode: "copy" as const }], looseEntries: false } };
    };

    it("keeps books that were stored, with their images, and adds them once", async () => {
      const { from, me, bookId, id, run, choice } = await start();
      vi.spyOn(db(), "transaction").mockImplementationOnce(async (...args) => {
        await run(...args);
        throw lost();
      });
      const { projectIds } = await confirmImport(me, id, choice);
      expect(await portrait(me, projectIds[0])).toEqual(await portrait(from, bookId));
      expect((await traces(me)).transfers).toEqual([]);
      await expect(confirmImport(me, id, choice)).rejects.toMatchObject({ code: "not_found" });
      expect(await db().$count(projects, eq(projects.userId, me))).toBe(1);
    });

    it("clears up after a commit that did not happen, and the same upload can be tried again", async () => {
      const { me, id, run, before, choice } = await start();
      vi.spyOn(db(), "transaction").mockImplementationOnce((act, config) =>
        run(async (tx) => {
          await act(tx);
          throw lost();
        }, config),
      );
      await expect(confirmImport(me, id, choice)).rejects.toThrow("Connection terminated");
      expect(await traces(me)).toMatchObject({ projects: 0, assets: 0, images: before.images });
      expect((await confirmImport(me, id, choice)).projectIds).toHaveLength(1);
    });

    it("touches nothing while the database cannot tell", async () => {
      const { from, me, bookId, id, run, choice } = await start();
      vi.spyOn(db(), "transaction").mockImplementationOnce(async (...args) => {
        await run(...args);
        throw lost();
      });
      vi.spyOn(db(), "execute").mockImplementation((() => Promise.reject(lost())) as never);
      await expect(confirmImport(me, id, choice)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Look on your shelf first") });
      vi.restoreAllMocks();
      const [book] = await db().select().from(projects).where(eq(projects.userId, me));
      expect(await portrait(me, book.id)).toEqual(await portrait(from, bookId));
      // The file is not offered again, so it cannot be added twice, and it goes after a day.
      await expect(confirmImport(me, id, choice)).rejects.toMatchObject({ code: "not_found" });
      const folder = await transferFolder(me);
      const [left] = await readdir(folder);
      expect(left).toMatch(/\.upload\.reading$/);
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await utimes(join(folder, left), old, old);
      await transferFolder(me);
      expect(await readdir(folder)).toEqual([]);
    });
  });

  it("carries the whole library, and never accounts or settings nobody asked for", async () => {
    const [from, to] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const [deleted] = await db().insert(projects).values({ userId: from, title: "Old try", deletedAt: new Date() }).returning();
    const face = await picture(from, "#456");
    await db().insert(entries).values({ userId: from, kind: "character", title: "Nobody's", data: { portraitAssetId: face } });
    await db().insert(goals).values({ userId: from, kind: "weekly", targetWords: 2_000 });
    await db().insert(preferences).values({ userId: from, data: { theme: "dark" } });
    const { zip, name } = await backup(from, null);
    expect(name).toMatch(/^Longhand library /);
    const files = unpack(zip);
    expect(json(files["library.json"]).preferences).toEqual({ theme: "dark" });
    const everything = Object.entries(files).filter(([file]) => file.endsWith(".json")).map(([, bytes]) => Buffer.from(bytes).toString()).join();
    expect(everything).not.toContain(from);
    expect(everything).not.toContain("@test.invalid");

    const books = [{ sourceId: bookId, mode: "skip" as const }, { sourceId: deleted.id, mode: "copy" as const }];
    const id = await upload(to, zip);
    const preview = await previewImport(to, id);
    expect(preview.books.map((book) => book.title)).toEqual(["The Long Road", "Old try"]);
    expect(preview.books.map((book) => book.deleted)).toEqual([false, true]);
    expect(preview).toMatchObject({ looseEntries: 1, looseGoals: 1, dictionaryWords: 0, settings: true, firstUse: true });
    const { projectIds } = await confirmImport(to, id, { books, looseEntries: true });
    expect(projectIds).toHaveLength(1);
    // Whoever chooses a deleted book wants it back.
    expect(await projectOf(projectIds[0])).toMatchObject({ title: "Old try", deletedAt: null });
    const [loose] = await db().select().from(entries).where(eq(entries.userId, to));
    expect(loose).toMatchObject({ title: "Nobody's", projectId: null });
    expect(loose.data.portraitAssetId).not.toBe(face);
    expect(existsSync(assetPath(loose.data.portraitAssetId!))).toBe(true);
    expect(await db().$count(goals, eq(goals.userId, to))).toBe(1);
    expect(await db().$count(preferences, eq(preferences.userId, to))).toBe(0);

    // The same file again: neither the goal for every book nor the character is doubled.
    const again = await upload(to, zip);
    expect(await previewImport(to, again)).toMatchObject({ looseEntries: 0, looseGoals: 0, firstUse: false });
    expect(await confirmImport(to, again, { books: [], looseEntries: true })).toMatchObject({ projectIds: [], looseEntries: 0, looseGoals: 0 });
    expect(await db().$count(goals, eq(goals.userId, to))).toBe(1);
    expect(await db().$count(entries, eq(entries.userId, to))).toBe(1);
  });

  it("adds a loose note again only when it differs or the one here is in Deleted", async () => {
    const [me, stranger] = [await writer(), await writer()];
    const note = { kind: "note" as const, title: "Tides", body: "High at six", tags: ["sea"], data: { category: "Research", role: "Almanac" } };
    await db().insert(entries).values([{ userId: me, ...note }, { userId: stranger, ...note }]);
    const { zip } = await backup(me, null);
    const again = async () => (await confirmImport(me, await upload(me, zip), { books: [], looseEntries: true })).looseEntries;
    expect(await again()).toBe(0);
    await db().update(entries).set({ body: "High at seven" }).where(eq(entries.userId, me));
    expect(await again()).toBe(1);
    expect(await again()).toBe(0);
    await db().update(entries).set({ deletedAt: new Date() }).where(eq(entries.userId, me));
    expect(await again()).toBe(1);
    expect(await db().$count(entries, eq(entries.userId, me))).toBe(3);

    // A portrait that was taken away is the same as none.
    await db().insert(entries).values({ userId: me, kind: "character", title: "Faceless", data: { age: "9", portraitAssetId: null } as never });
    const faceless = await backup(me, null);
    expect((await previewImport(me, await upload(me, faceless.zip))).looseEntries).toBe(0);

    // The same words with another picture are another character.
    const [first, second] = [await picture(me, "#246"), await picture(me, "#642")];
    const face = (portraitAssetId: string) => ({ userId: me, kind: "character" as const, title: "Ana", data: { portraitAssetId } });
    await db().insert(entries).values([face(first), face(second)]);
    const faces = await backup(me, null);
    await db().delete(entries).where(and(eq(entries.userId, me), eq(entries.title, "Ana")));
    await db().insert(entries).values(face(first));
    expect((await confirmImport(me, await upload(me, faces.zip), { books: [], looseEntries: true })).looseEntries).toBe(1);
  });

  describe("the same as now", () => {
    const sameIn = async (me: string, zip: Uint8Array) => (await previewImport(me, await upload(me, zip))).books[0].existing!.same;

    it("holds for the book itself and for one that came from the file", async () => {
      const [me, other] = [await writer(), await writer()];
      const bookId = await richBook(me);
      const { zip } = await backup(me, bookId);
      const book = (await previewImport(me, await upload(me, zip))).books[0];
      expect(book.existing).toMatchObject({ id: bookId, same: true });
      expect(book.also).toEqual({ drafts: 1, versions: 2, characters: 1, notes: 0, pictures: 4 });
      await add(other, zip, bookId);
      expect(await sameIn(other, zip)).toBe(true);
      // Opening a book, or saving a version of it, changes nothing in it.
      await db().update(projects).set({ lastOpenedAt: new Date(), updatedAt: new Date() }).where(eq(projects.id, bookId));
      await db().insert(documentVersions).values({ documentId: (await firstOf(bookId)).id, kind: "auto", state: emptyState(), wordCount: 0 });
      const [blank] = await db().select({ id: nodes.id }).from(nodes).where(and(eq(nodes.projectId, bookId), eq(nodes.title, "Blank")));
      for (const content of [docOf(), docOf({ type: "paragraph" })]) {
        await db().update(documents).set({ state: storedState(content) }).where(eq(documents.id, blank.id));
        expect(await sameIn(me, zip)).toBe(true);
      }
    });

    const firstOf = async (projectId: string) =>
      (
        await db()
          .select({ id: nodes.id, title: nodes.title })
          .from(nodes)
          .where(and(eq(nodes.projectId, projectId), eq(nodes.title, "One")))
      )[0];
    const setText = async (projectId: string, state: Uint8Array) => db().update(documents).set({ state }).where(eq(documents.id, (await firstOf(projectId)).id));
    const stateOf = async (projectId: string) => (await db().select().from(documents).where(eq(documents.id, (await firstOf(projectId)).id)))[0].state;

    it.each<[string, (projectId: string, me: string) => Promise<unknown>]>([
      ["a word", (id) => setText(id, text(docOf(paragraph("Other words"))).state)],
      ["only the look of a word", async (id) => setText(id, storedState(JSON.parse(JSON.stringify(toJSON(await stateOf(id))).replace('"bold"', '"italic"'))))],
      ["a picture", async (id, me) => {
        const other = await picture(me, "#abc");
        const { content, comments } = readText(await stateOf(id), () => true);
        await setText(id, storedState(JSON.parse(JSON.stringify(content).replace(/"assetId":"[^"]+"/, `"assetId":"${other}"`)), comments));
      }],
      ["a chapter's name", async (id) => db().update(nodes).set({ title: "Uno" }).where(eq(nodes.id, (await firstOf(id)).id))],
      ["a deleted chapter", async (id) => db().update(nodes).set({ deletedAt: new Date() }).where(and(eq(nodes.projectId, id), eq(nodes.title, "Blank")))],
      ["the synopsis", (id) => db().update(projects).set({ synopsis: "Another" }).where(eq(projects.id, id))],
      ["a character", (id) => db().update(entries).set({ body: "Tall" }).where(and(eq(entries.projectId, id), eq(entries.title, "Mira")))],
      ["a goal", (id) => db().delete(goals).where(and(eq(goals.projectId, id), eq(goals.kind, "daily")))],
      ["a text that cannot be read", (id) => setText(id, new Uint8Array([1, 2, 3]))],
    ])("does not hold after a change to %s, also when the date did not move", async (_, change) => {
      const me = await writer();
      const bookId = await richBook(me);
      const { zip } = await backup(me, bookId);
      await change(bookId, me);
      expect(await sameIn(me, zip)).toBe(false);
    });
  });

  it("replaces only the book that was shown", async () => {
    const [me, stranger] = [await writer(), await writer()];
    const bookId = await richBook(me);
    const { zip } = await backup(me, bookId);
    const sibling = await add(me, zip, bookId);
    const theirs = await add(stranger, zip, bookId);
    const id = await upload(me, zip);
    const replace = (existingId: string) => confirmImport(me, id, { books: [{ sourceId: bookId, mode: "replace", existingId }], looseEntries: false });
    expect((await previewImport(me, id)).books[0].existing!.id).toBe(bookId);
    // Deleted in another tab, so by now the copy would be the match.
    await db().update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, bookId));
    for (const shown of [bookId, theirs, randomUUID()]) await expect(replace(shown)).rejects.toMatchObject({ code: "conflict" });
    expect(await db().$count(projects, eq(projects.userId, me))).toBe(2);
    expect((await projectOf(sibling)).deletedAt).toBeNull();
    expect((await projectOf(theirs)).deletedAt).toBeNull();

    // The upload is still there for a new look.
    expect((await previewImport(me, id)).books[0].existing!.id).toBe(sibling);
    await replace(sibling);
    expect((await projectOf(sibling)).deletedAt).not.toBeNull();
  });

  it("keeps titles that two books in the file share, and tells copies apart all the same", async () => {
    const [from, me] = [await writer(), await writer()];
    const ids = (await db().insert(projects).values(["Untitled", "Untitled"].map((title) => ({ userId: from, title }))).returning()).map((book) => book.id);
    const { zip } = await backup(from, null);
    const all = (mode: ImportMode) => ({ books: ids.map((sourceId) => ({ sourceId, mode })), looseEntries: false });
    const titles = async (mode: ImportMode) => (await confirmImport(me, await upload(me, zip), all(mode))).books.map((book) => book.title);
    expect(await titles("copy")).toEqual(["Untitled", "Untitled"]);
    expect((await previewImport(me, await upload(me, zip))).books.map((book) => book.existing!.same)).toEqual([true, true]);
    expect(await titles("replace")).toEqual(["Untitled", "Untitled"]);
    expect(await titles("copy")).toEqual(["Untitled (imported)", "Untitled (imported 2)"]);

    // The copy that is made now and the one in the file do not end up with one title.
    const bookId = await richBook(me);
    const copyId = await add(me, (await backup(me, bookId)).zip, bookId);
    const both = await upload(me, (await backup(me, null)).zip);
    await db().update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, copyId));
    const made = await confirmImport(me, both, { books: [bookId, copyId].map((sourceId) => ({ sourceId, mode: "copy" })), looseEntries: false });
    expect(made.books.map((book) => book.title)).toEqual(["The Long Road (imported)", "The Long Road (imported 2)"]);
  });

  it("gives every copy a title of its own", async () => {
    const me = await writer();
    const long = "x".repeat(300);
    const bookId = await richBook(me);
    const { zip } = await backup(me, bookId);
    for (const title of ["The Long Road (imported)", "The Long Road (imported 2)", "The Long Road (imported 3)"]) {
      expect((await projectOf(await add(me, zip, bookId))).title).toBe(title);
    }
    // A copy of a copy counts on, instead of saying it twice.
    const [copy] = await db().select().from(projects).where(and(eq(projects.userId, me), eq(projects.title, "The Long Road (imported)")));
    expect((await projectOf(await add(me, (await backup(me, copy.id)).zip, copy.id))).title).toBe("The Long Road (imported 4)");
    await db().update(projects).set({ title: long }).where(eq(projects.id, bookId));
    const { title } = await projectOf(await add(me, (await backup(me, bookId)).zip, bookId));
    expect(title).toBe(`${"x".repeat(289)} (imported)`);
  });

  it("puts a book and its copy back in the place of the right ones on another computer", async () => {
    const [from, me] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const copyId = await add(from, (await backup(from, bookId)).zip, bookId);
    const { zip } = await backup(from, null);
    const choose = (mode: ImportMode) => ({ books: [{ sourceId: bookId, mode }, { sourceId: copyId, mode }], looseEntries: false });
    const first = await confirmImport(me, await upload(me, zip), choose("copy"));
    expect(first.books.map((book) => book.title)).toEqual(["The Long Road", "The Long Road (imported)"]);
    const id = await upload(me, zip);
    const shown = new Map((await previewImport(me, id)).books.map((book) => [book.sourceId, book.existing]));
    expect([shown.get(bookId), shown.get(copyId)]).toMatchObject(first.projectIds.map((one) => ({ id: one, same: true })));
    const second = await confirmImport(me, id, choose("replace"));
    expect(second.books.map((book) => book.title)).toEqual(["The Long Road", "The Long Road (imported)"]);
    const live = (await db().select().from(projects).where(eq(projects.userId, me))).filter((project) => !project.deletedAt);
    expect(live.map((project) => project.id).sort()).toEqual([...second.projectIds].sort());
    expect((await daysOf(second.projectIds[0])).map((row) => row.added)).toEqual([120, 30]);

    // Also when neither title tells them apart any more.
    await db().update(projects).set({ title: "Renamed" }).where(inArray(projects.id, second.projectIds));
    const third = await confirmImport(me, await upload(me, zip), choose("replace"));
    const after = (await db().select().from(projects).where(eq(projects.userId, me))).filter((project) => !project.deletedAt);
    expect(after.map((project) => project.id).sort()).toEqual([...third.projectIds].sort());
  });

  it("adds the days that the replaced book never had", async () => {
    const [from, me] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const january = (await backup(from, bookId)).zip;
    await db().insert(writingDays).values([
      { userId: from, projectId: bookId, day: "2026-11-05", wordsAdded: 50 },
      { userId: from, projectId: bookId, day: "2026-11-06", wordsAdded: 60 },
      { userId: from, projectId: bookId, day: "2026-11-07", wordsAdded: 70 },
    ]);
    const december = (await backup(from, bookId)).zip;

    const first = await add(me, january, bookId);
    const copy = await add(me, january, bookId);
    await db().insert(writingDays).values([
      { userId: me, projectId: first, day: "2026-11-07", wordsAdded: 7 },
      { userId: me, projectId: first, day: "2026-11-08", wordsAdded: 8 },
      { userId: me, projectId: copy, day: "2026-11-06", wordsAdded: 6 },
    ]);
    // A copy beside them brings no days.
    expect(await daysOf(await add(me, december, bookId))).toEqual([]);
    const next = await add(me, december, bookId, "replace");
    expect((await projectOf(first)).deletedAt).not.toBeNull();
    // The 6th is counted by the copy, and what was written here on the 7th stays.
    expect((await daysOf(next)).map((row) => [row.day.slice(-2), row.added])).toEqual([["01", 120], ["02", 30], ["05", 50], ["07", 7], ["08", 8]]);
    expect((await daysOf(copy)).map((row) => row.added)).toEqual([6]);
  });

  it("brings the word history along when the book here is in Deleted", async () => {
    const [me, stranger] = [await writer(), await writer()];
    const bookId = await richBook(me);
    const { zip } = await backup(me, bookId);
    await add(stranger, zip, bookId);
    await db().insert(writingDays).values({ userId: me, projectId: bookId, day: "2026-11-03", wordsAdded: 7 });
    const second = await add(me, zip, bookId, "replace");
    await db().update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, second));
    // The days are in one deleted copy, and the other one was written in on a day that both have.
    await db().insert(writingDays).values({ userId: me, projectId: bookId, day: "2026-11-02", wordsAdded: 5, wordsRemoved: 1 });
    const third = await add(me, zip, bookId);
    expect(await daysOf(third)).toEqual([
      { day: "2026-11-01", added: 120, removed: 10 }, { day: "2026-11-02", added: 35, removed: 1 }, { day: "2026-11-03", added: 7, removed: 0 },
    ]);
    expect([await daysOf(bookId), await daysOf(second)]).toEqual([[], []]);
    expect(await db().$count(writingDays, eq(writingDays.userId, stranger))).toBe(2);

    // Nobody counts them any more: they come from the file.
    await db().delete(writingDays).where(eq(writingDays.userId, me));
    await db().update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, third));
    expect((await daysOf(await add(me, zip, bookId))).map((row) => row.added)).toEqual([120, 30]);
  });

  it("says which books came back and which are archived", async () => {
    const [from, me] = [await writer(), await writer()];
    const [one] = await db().insert(projects).values({ userId: from, title: "One" }).returning();
    const [two] = await db().insert(projects).values({ userId: from, title: "Two", archivedAt: new Date() }).returning();
    const { zip } = await backup(from, null);
    const result = await confirmImport(me, await upload(me, zip), { books: [one, two].map(({ id }) => ({ sourceId: id, mode: "copy" })), looseEntries: true });
    expect(result.books).toEqual([
      { id: result.projectIds[0], title: "One", archived: false }, { id: result.projectIds[1], title: "Two", archived: true },
    ]);
    expect(result).toMatchObject({ looseEntries: 0, looseGoals: 0, dictionaryWords: 0, settings: false, theme: null });
  });

  describe("settings in a file", () => {
    const send = async (me: string, saved: Record<string, unknown>, settings?: boolean) => {
      const id = await upload(me, pack({ "library.json": { entries: [], goals: [], preferences: saved } }));
      const preview = await previewImport(me, id);
      return { preview, result: await confirmImport(me, id, { books: [], looseEntries: false, ...(settings !== undefined && { settings }) }) };
    };
    const savedOf = async (me: string) => (await db().select().from(preferences).where(eq(preferences.userId, me)))[0]?.data;
    const here: Partial<Preferences> = { theme: "light", fontSize: 20, dictionary: ["Mira", "quay"], shortcuts: { search: "Mod-j" } as Preferences["shortcuts"] };

    it("only adds the missing dictionary words when nobody asked for more", async () => {
      const me = await writer();
      await db().insert(preferences).values({ userId: me, data: here });
      const { preview, result } = await send(me, { theme: "dark", dictionary: ["quay", "Ana", "Ana"] });
      expect(preview).toMatchObject({ dictionaryWords: 1, settings: true });
      expect(result).toMatchObject({ dictionaryWords: 1, settings: false, theme: null });
      expect(await savedOf(me)).toEqual({ ...here, dictionary: ["Mira", "quay", "Ana"] });
    });

    it("brings the good ones back when asked, and leaves out what Settings would refuse", async () => {
      const me = await writer();
      await db().insert(preferences).values({ userId: me, data: here });
      const shortcuts = { ...DEFAULT_PREFERENCES.shortcuts, focusMode: "Mod-k" };
      const { result } = await send(
        me,
        { theme: "dark", fontSize: 900, dailyGoal: 750, dictionary: ["x".repeat(101)], shortcuts, unknown: 1, toolbar: "bold" },
        true,
      );
      expect(result).toMatchObject({ settings: true, theme: "dark", dictionaryWords: 0 });
      expect(await savedOf(me)).toEqual({ ...here, theme: "dark", dailyGoal: 750, shortcuts });
    });

    it("takes each good shortcut on its own, as from a version that had fewer", async () => {
      const me = await writer();
      await db().insert(preferences).values({ userId: me, data: here });
      const { preview, result } = await send(me, { shortcuts: { focusMode: "Mod-k", newChapter: "", saveVersion: 7, unknown: "Mod-u" } }, true);
      expect([preview.settings, result.settings]).toEqual([true, true]);
      expect((await savedOf(me)).shortcuts).toEqual({ search: "Mod-j", focusMode: "Mod-k" });
      expect((await send(me, { shortcuts: { newChapter: "", unknown: "Mod-u" } })).preview.settings).toBe(false);
      expect((await send(me, { shortcuts: "Mod-k" })).preview.settings).toBe(false);
    });

    it("keeps the dictionary to the size that Settings can save", async () => {
      const me = await writer();
      const words = (from: string, count: number) => Array.from({ length: count }, (_, i) => `${from}${i}`);
      await db().insert(preferences).values({ userId: me, data: { dictionary: words("a", 9_990) } });
      expect((await send(me, { dictionary: words("b", 10_000) })).result.dictionaryWords).toBe(10);
      expect((await savedOf(me)).dictionary).toHaveLength(10_000);
      expect((await send(me, { dictionary: words("b", 10_000) })).result.dictionaryWords).toBe(0);
    });
  });

  it("spreads a long history over several entries", { timeout: 60_000 }, async () => {
    const [from, to] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const [mine] = await db()
      .select({ id: documents.id })
      .from(documents)
      .innerJoin(nodes, eq(nodes.id, documents.nodeId))
      .where(and(eq(nodes.projectId, bookId), eq(documents.name, "Darker")));
    for (const word of ["first ", "second ", "third "]) {
      const { state, wordCount } = text(docOf(paragraph(word.repeat(Math.ceil(14_000_000 / word.length)))));
      await db().insert(documentVersions).values({ documentId: mine.id, kind: "auto", state, wordCount });
    }
    const { zip } = await backup(from, bookId);
    expect(Object.keys(unpack(zip))).toContain(`books/${bookId}/drafts/${mine.id}-2.json`);
    const copy = await add(to, zip, bookId);
    const words = (projectId: string) =>
      db()
        .select({ words: documentVersions.wordCount })
        .from(documentVersions)
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .innerJoin(nodes, eq(nodes.id, documents.nodeId))
        .where(eq(nodes.projectId, projectId))
        .orderBy(asc(documentVersions.wordCount));
    expect(await words(copy)).toEqual(await words(bookId));
  });

  it("downloads for this site only, and keeps no file afterwards", async () => {
    const me = await writer();
    await richBook(me);
    const get = (site: string) => downloadBackup(new Request("http://localhost/x", { headers: { "sec-fetch-site": site } }), me, null);
    await expect(get("cross-site")).rejects.toMatchObject({ code: "forbidden" });
    const response = await get("same-origin");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.headers.get("content-length")).toBe(String(bytes.length));
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="Longhand library .*\.longhand"/);
    expect(Object.keys(unpack(bytes))).toContain("library.json");
    expect((await traces(me)).transfers).toEqual([]);
  });

  it("backs up only the writer's own books", async () => {
    const [me, stranger] = [await writer(), await writer()];
    const bookId = await richBook(me);
    await expect(buildBackup(stranger, { projectId: bookId })).rejects.toMatchObject({ code: "not_found" });
    expect((await traces(stranger)).transfers).toEqual([]);
    expect(Object.keys(unpack((await backup(stranger, null)).zip))).toEqual(["library.json"]);
  });

  it("continues an upload where it stopped", async () => {
    const [me, stranger] = [await writer(), await writer()];
    const small = smallBook();
    const zip = pack(small.files);
    const { id } = await startImport(me, zip.length);
    expect(await receivePart(me, id, 0, zip.slice(0, 100))).toEqual({ received: 100 });
    await expect(previewImport(me, id)).rejects.toMatchObject({ code: "conflict" });
    await expect(confirmImport(me, id, { books: [], looseEntries: false })).rejects.toMatchObject({ code: "conflict" });
    // The wrong place, and a question without any bytes, both answer how much there is.
    expect(await receivePart(me, id, 500, zip.slice(500))).toEqual({ received: 100 });
    expect(await receivePart(me, id, 0, zip)).toEqual({ received: 100 });
    expect(await receivePart(me, id, 0, new Uint8Array())).toEqual({ received: 100 });
    await expect(receivePart(me, id, 100, zip)).rejects.toMatchObject({ code: "too_large" });
    await expect(receivePart(stranger, id, 100, zip.slice(100))).rejects.toMatchObject({ code: "not_found" });

    // The same part sent twice at once is written once.
    const twice = await Promise.all([receivePart(me, id, 100, zip.slice(100, 300)), receivePart(me, id, 100, zip.slice(100, 250))]);
    expect(twice).toEqual([{ received: 300 }, { received: 300 }]);
    expect(await receivePart(me, id, 300, zip.slice(300))).toEqual({ received: zip.length });
    expect((await previewImport(me, id)).books).toHaveLength(1);
    await cancelImport(me, id);
    await cancelImport(me, id);
    expect((await traces(me)).transfers).toEqual([]);
  });

  it("keeps a few uploads for a day, and refuses sizes it cannot read", async () => {
    const me = await writer();
    for (const bytes of [0, -1, 200 * 1024 * 1024 + 1]) await expect(startImport(me, bytes)).rejects.toThrow(/empty|200 MB/);
    for (let i = 0; i < 5; i++) await startImport(me, 10);
    const folder = await transferFolder(me);
    const names = await readdir(folder);
    expect(names).toHaveLength(3);
    const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(join(folder, names[0]), yesterday, yesterday);
    await expect(receivePart(me, names[0].split(".")[0], 0, new Uint8Array(1))).rejects.toMatchObject({ code: "not_found" });
    expect(await readdir(folder)).toHaveLength(2);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
  });

  it("adds a file once, however often the button is pressed", async () => {
    const me = await writer();
    const small = smallBook();
    const path = await save(dataDir, pack(small.files));
    const { id } = await startImportFromFile(me, path);
    expect(existsSync(path)).toBe(true);
    const choice = { books: [{ sourceId: small.id, mode: "copy" as const }], looseEntries: false };
    const results = await Promise.allSettled([confirmImport(me, id, choice), confirmImport(me, id, choice)]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db().$count(projects, eq(projects.userId, me))).toBe(1);
  });

  it("keeps the upload when only the choice was wrong", async () => {
    const me = await writer();
    const small = smallBook();
    const id = await upload(me, pack(small.files));
    await expect(confirmImport(me, id, { books: [{ sourceId: randomUUID(), mode: "copy" }], looseEntries: false })).rejects.toMatchObject({ code: "invalid" });
    await expect(previewImport(me, id)).resolves.toMatchObject({ books: [{ title: "Small", words: 2, chapters: 1 }] });
  });

  it("leaves nothing behind when a file turns out to be damaged", async () => {
    const [from, me] = [await writer(), await writer()];
    const bookId = await richBook(from);
    const { zip } = await backup(from, bookId);
    const before = await traces(me);
    const choice = { books: [{ sourceId: bookId, mode: "copy" as const }], looseEntries: true };
    const damage = async (change: (files: Record<string, unknown>) => void) => {
      const files: Record<string, unknown> = unpack(zip);
      change(files);
      const bytes = pack(files);
      await expect(confirmImport(me, await upload(me, bytes), choice)).rejects.toMatchObject({ code: "invalid" });
      expect(await traces(me)).toEqual(before);
    };
    const find = (files: Record<string, unknown>, part: RegExp) => Object.keys(files).filter((name) => part.test(name)).at(-1)!;

    // The last image fails after the others have been stored and all rows have been written.
    await damage((files) => (files[find(files, /^images/)] = new Uint8Array(Buffer.from("not a picture"))));
    await damage((files) => (files[find(files, /^images/)] = new Uint8Array(Buffer.from("RIFF\x0c\0\0\0WEBPVP8 \0\0\0\0", "latin1"))));
    await damage((files) => (files[find(files, /^images/)] = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))));
    await damage((files) => {
      const name = find(files, /drafts/);
      files[name] = { ...json(files[name] as Uint8Array), content: docOf(paragraph("x", [{ type: "link", attrs: { href: "javascript:alert(1)" } }])) };
    });
    await damage((files) => delete files[find(files, /^images/)]);

    const cut = zip.slice(0, zip.length - 500);
    await expect(previewImport(me, await upload(me, cut))).rejects.toMatchObject({ code: "invalid" });
    expect(await traces(me)).toEqual(before);
  });

  it("strips what does not belong in an image, and keeps Longhand's own byte for byte", async () => {
    const me = await writer();
    const photo = await sharp({ create: { width: 3000, height: 20, channels: 3, background: "#777" } })
      .withExifMerge({ IFD0: { Make: "Probe camera" } })
      .webp()
      .toBuffer();
    const image = randomUUID();
    const small = smallBook();
    small.book.project.coverAssetId = image as never;
    const projectId = await add(me, pack({ ...small.files, [`images/${image}.webp`]: new Uint8Array(photo) }), small.id);
    const [row] = await db().select().from(assets).where(eq(assets.projectId, projectId));
    expect(row).toMatchObject({ width: 2400, id: (await projectOf(projectId)).coverAssetId });
    expect((await readFile(assetPath(row.id))).includes("Probe camera")).toBe(false);
  });

  it("makes a book from a manuscript without counting today's words", async () => {
    const me = await writer();
    const send = (value: unknown) => importManuscript(me, Buffer.from(JSON.stringify(value)));
    const project = await send({
      title: " From Word ",
      chapters: [{ title: "One", content: docOf(paragraph("Three little words")) }, { title: "", content: { type: "doc", content: [] } }],
    });
    expect(project).toMatchObject({ title: "From Word", wordCount: 3, status: "drafting" });
    const tree = await db().select().from(nodes).where(eq(nodes.projectId, project.id)).orderBy(asc(nodes.position));
    expect(tree.map((node) => [node.title, node.wordCount])).toEqual([["One", 3], ["", 0]]);
    const [draft] = await db().select().from(documents).where(eq(documents.nodeId, tree[0].id));
    expect(draft).toMatchObject({ id: tree[0].id, isPrimary: true, plainText: "Three little words" });
    expect(await daysOf(project.id)).toEqual([]);

    const chapter = { title: "x", content: docOf(paragraph("x")) };
    for (const bad of [
      { title: "", chapters: [chapter] },
      { title: "x", chapters: [] },
      { title: "x", chapters: Array(2_001).fill(chapter) },
      { title: "x", chapters: [{ ...chapter, title: "x".repeat(301) }] },
      { title: "x", chapters: [chapter, { title: "x", content: docOf(paragraph("x", [{ type: "link", attrs: { href: "javascript:x" } }])) }] },
      { title: "x", chapters: [{ title: "x", content: docOf({ type: "image", attrs: { assetId: randomUUID() } }) }] },
      { title: "x", chapters: [{ title: "x" }] },
    ]) {
      await expect(send(bad)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await db().$count(projects, eq(projects.userId, me))).toBe(1);
  });
});
