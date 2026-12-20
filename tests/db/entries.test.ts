import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@/server/db";
import type * as Entries from "@/server/services/entries";

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

// Runs only against a disposable test database. Never point this at the real one.
describe.skipIf(!process.env.TEST_DATABASE_URL)("entries service", () => {
  const owner = randomUUID();
  const other = randomUUID();
  let pool: Pool;
  let testDb: NodePgDatabase<typeof schema>;
  let svc: typeof Entries;
  let bookA: string;
  let bookB: string;
  let chapterA: string;
  let chapterB: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    testDb = drizzle(pool, { schema });
    // db() reuses this instance, so the services run against the test database.
    (globalThis as unknown as { longhandDb?: unknown }).longhandDb = testDb;
    svc = await import("@/server/services/entries");

    await testDb.insert(schema.user).values([
      { id: owner, name: "Owner", email: `${owner}@test.invalid` },
      { id: other, name: "Other", email: `${other}@test.invalid` },
    ]);
    [bookA, bookB] = (
      await testDb
        .insert(schema.projects)
        .values([{ userId: owner, title: "A" }, { userId: owner, title: "B" }])
        .returning({ id: schema.projects.id })
    ).map((p) => p.id);
    [chapterA, chapterB] = (
      await testDb
        .insert(schema.nodes)
        .values([
          { projectId: bookA, kind: "chapter", position: 0 },
          { projectId: bookB, kind: "chapter", position: 0 },
        ])
        .returning({ id: schema.nodes.id })
    ).map((n) => n.id);
  });

  afterAll(async () => {
    // Deleting the users cascades to their books, nodes and entries.
    await pool.query(`delete from "user" where id = any($1)`, [[owner, other]]);
    await pool.end();
  });

  it("refuses links to chapters of another book", async () => {
    await expect(
      svc.createEntry(owner, { kind: "note", projectId: bookA, nodeIds: [chapterB] }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses links on a note that is not tied to a book", async () => {
    await expect(
      svc.createEntry(owner, { kind: "note", projectId: null, nodeIds: [chapterA] }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("does not find another user's book", async () => {
    await expect(
      svc.createEntry(other, { kind: "note", projectId: bookA }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("does not list or update another user's entries", async () => {
    const entry = await svc.createEntry(owner, { kind: "character", projectId: bookA, title: "Ada" });
    expect(await svc.listEntries(other, bookA)).toEqual([]);
    await expect(svc.updateEntry(other, entry.id, { title: "Mine now" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("replaces the whole link set and merges data over the saved data", async () => {
    const entry = await svc.createEntry(owner, {
      kind: "character",
      projectId: bookA,
      data: { role: "villain", age: "40" },
      nodeIds: [chapterA],
    });
    const updated = await svc.updateEntry(owner, entry.id, { nodeIds: [], data: { age: "41" } });
    expect(updated.nodeIds).toEqual([]);
    expect(updated.data).toEqual({ role: "villain", age: "41" });
  });

  it("keeps both fields when two overlapping saves change different fields", async () => {
    for (let round = 0; round < 10; round++) {
      const entry = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "", body: "" });
      await Promise.all([
        svc.updateEntry(owner, entry.id, { body: `body ${round}` }),
        svc.updateEntry(owner, entry.id, { title: `title ${round}` }),
      ]);
      const saved = (await svc.listEntries(owner, bookA)).find((e) => e.id === entry.id);
      expect(saved).toMatchObject({ title: `title ${round}`, body: `body ${round}` });
    }
  });

  it("does not bring back an entry when an autosave overlaps a delete", async () => {
    for (let round = 0; round < 10; round++) {
      const entry = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Gone", body: "" });
      // The autosave may land before the delete or be refused after it. Either way the note stays deleted.
      await Promise.allSettled([
        svc.updateEntry(owner, entry.id, { body: "late autosave" }),
        svc.updateEntry(owner, entry.id, { deleted: true }),
      ]);
      expect(await svc.listEntries(owner, bookA)).not.toContainEqual(expect.objectContaining({ id: entry.id }));
    }
  });

  it("keeps the saved text as a second entry when an edit is based on older text", async () => {
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Plan", body: "Page one" });
    await pause();
    // The phone saves a second page first.
    await svc.updateEntry(owner, note.id, { body: "Page one. Page two" });
    // The laptop edit started from the creation and only changes one character.
    const laptop = await svc.updateEntry(owner, note.id, { body: "Page one!", basedOn: note.updatedAt });

    expect(laptop.body).toBe("Page one!");
    const copy = (await svc.listEntries(owner, bookA)).find((e) => e.title === "Plan (other copy)");
    expect(copy).toMatchObject({ kind: "note", projectId: bookA, body: "Page one. Page two", pinned: false });
    expect(copy?.id).not.toBe(note.id);
  });

  it("makes no copy for two quick saves from the same device", async () => {
    const title = `Quick ${randomUUID()}`;
    const first = await svc.createEntry(owner, { kind: "note", projectId: bookA, title, body: "a" });
    const second = await svc.updateEntry(owner, first.id, { body: "ab", basedOn: first.updatedAt });
    await svc.updateEntry(owner, first.id, { body: "abc", basedOn: second.updatedAt });
    const matches = (await svc.listEntries(owner, bookA)).filter((e) => e.title.startsWith(title));
    expect(matches).toHaveLength(1);
  });

  it("makes no copy when only tags, pinned or links change, or when the text is equal", async () => {
    const title = `Quiet ${randomUUID()}`;
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title, body: "Same" });
    await pause();
    await svc.updateEntry(owner, note.id, { body: "Same" });
    await svc.updateEntry(owner, note.id, { tags: ["x"], pinned: true, nodeIds: [chapterA], basedOn: note.updatedAt });
    await svc.updateEntry(owner, note.id, { body: "Same", title, basedOn: note.updatedAt });
    const matches = (await svc.listEntries(owner, bookA)).filter((e) => e.title.startsWith(title));
    expect(matches).toHaveLength(1);
  });

  it("makes no copy when basedOn is absent", async () => {
    const title = `Blind ${randomUUID()}`;
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title, body: "one" });
    await pause();
    await svc.updateEntry(owner, note.id, { body: "two" });
    await svc.updateEntry(owner, note.id, { body: "three" });
    const matches = (await svc.listEntries(owner, bookA)).filter((e) => e.title.startsWith(title));
    expect(matches).toHaveLength(1);
  });

  it("copies links, keeps the suffix and stays within 300 characters", async () => {
    const note = await svc.createEntry(owner, {
      kind: "note",
      projectId: bookA,
      title: "t".repeat(300),
      body: "old",
      nodeIds: [chapterA],
    });
    await pause();
    // A newer save from another device, then an edit that started from the creation.
    await svc.updateEntry(owner, note.id, { body: "old, then newer" });
    await svc.updateEntry(owner, note.id, { body: "newer", basedOn: note.updatedAt });
    const copy = (await svc.listEntries(owner, bookA)).find((e) => e.title.endsWith(" (other copy)") && e.body === "old, then newer");
    expect(copy?.title.length).toBeLessThanOrEqual(300);
    expect(copy?.nodeIds).toEqual([chapterA]);
  });

  it("saves a note linked to a chapter that was later deleted", async () => {
    const [chapterC] = (
      await testDb.insert(schema.nodes).values({ projectId: bookA, kind: "chapter", position: 9 }).returning({ id: schema.nodes.id })
    ).map((n) => n.id);
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Linked", nodeIds: [chapterC] });
    await testDb.update(schema.nodes).set({ deletedAt: new Date() }).where(eq(schema.nodes.id, chapterC));
    // The client still sends the link it has, so the deleted chapter has to be accepted here.
    const saved = await svc.updateEntry(owner, note.id, { title: "Still editable", nodeIds: [chapterC] });
    expect(saved).toMatchObject({ title: "Still editable", nodeIds: [chapterC] });
    // Unlinking it afterwards works too.
    expect((await svc.updateEntry(owner, note.id, { nodeIds: [] })).nodeIds).toEqual([]);
  });

  it("hides a deleted entry and restores it with deleted: false", async () => {
    const entry = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Scrap" });
    await svc.updateEntry(owner, entry.id, { deleted: true });
    expect(await svc.listEntries(owner, bookA)).not.toContainEqual(expect.objectContaining({ id: entry.id }));

    await svc.updateEntry(owner, entry.id, { deleted: false });
    expect(await svc.listEntries(owner, bookA)).toContainEqual(expect.objectContaining({ id: entry.id }));
  });

  it("lists only the owner's deleted entries of one book, newest deletion first, and restores them", async () => {
    const first = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Deleted first" });
    const second = await svc.createEntry(owner, { kind: "note", projectId: bookA, title: "Deleted second" });
    const elsewhere = await svc.createEntry(owner, { kind: "note", projectId: bookB, title: "Other book" });
    await svc.updateEntry(owner, first.id, { deleted: true });
    await pause();
    await svc.updateEntry(owner, second.id, { deleted: true });
    await svc.updateEntry(owner, elsewhere.id, { deleted: true });

    const ids = (list: { id: string }[]) => list.map((e) => e.id);
    const mine = ids(await svc.listDeletedEntries(owner, bookA, "note"));
    expect(mine.indexOf(second.id)).toBeGreaterThanOrEqual(0);
    expect(mine.indexOf(second.id)).toBeLessThan(mine.indexOf(first.id));
    expect(mine).not.toContain(elsewhere.id);
    expect(ids(await svc.listDeletedEntries(other, bookA))).toEqual([]);
    expect(ids(await svc.listDeletedEntries(owner, bookB))).not.toContain(first.id);

    await svc.updateEntry(owner, first.id, { deleted: false });
    expect(ids(await svc.listDeletedEntries(owner, bookA, "note"))).not.toContain(first.id);
    expect(ids(await svc.listEntries(owner, bookA, "note"))).toContain(first.id);
  });

  it("keeps the other copy when the server clock has gone back", async () => {
    const title = `Clock ${randomUUID()}`;
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title, body: "Start" });
    await pause();
    await svc.updateEntry(owner, note.id, { body: "Phone text" });
    // The server clock was set back, so the phone's save is recorded earlier than the laptop's base.
    const earlier = new Date(Date.parse(note.updatedAt) - 3_600_000);
    await testDb.update(schema.entries).set({ updatedAt: earlier }).where(eq(schema.entries.id, note.id));

    await svc.updateEntry(owner, note.id, { body: "Laptop text", basedOn: note.updatedAt });

    const copies = (await svc.listEntries(owner, bookA)).filter((e) => e.title === `${title} (other copy)`);
    expect(copies).toHaveLength(1);
    expect(copies[0].body).toBe("Phone text");
  });

  it("matches basedOn to the millisecond the browser holds, so ordinary saves never conflict", async () => {
    const title = `Precise ${randomUUID()}`;
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA, title, body: "a" });
    // Postgres keeps microseconds. The browser only ever sees the millisecond value.
    await pool.query(`update entries set updated_at = '2026-12-20T10:00:00.123456+00' where id = $1`, [note.id]);

    await svc.updateEntry(owner, note.id, { body: "b", basedOn: "2026-12-20T10:00:00.123Z" });

    const matches = (await svc.listEntries(owner, bookA)).filter((e) => e.title.startsWith(title));
    expect(matches).toHaveLength(1);
  });

  it("saves one character field from an older page without undoing another, and keeps the other copy", async () => {
    const name = `Ines ${randomUUID()}`;
    const ines = await svc.createEntry(owner, { kind: "character", projectId: bookA, title: name, data: { age: "40", role: "Keeper" } });
    await pause();
    await svc.updateEntry(owner, ines.id, { data: { age: "41" } });
    const saved = await svc.updateEntry(owner, ines.id, { data: { role: "Captain" }, basedOn: ines.updatedAt });
    expect(saved.data).toEqual({ age: "41", role: "Captain" });
    const copy = (await svc.listEntries(owner, bookA)).find((e) => e.title === `${name} (other copy)`);
    expect(copy?.data).toEqual({ age: "41", role: "Keeper" });
  });

  it("removes a portrait with null, and refuses another user's picture", async () => {
    const picture = { mime: "image/webp" as const, bytes: 1, width: 1, height: 1 };
    const [mine, theirs] = await testDb
      .insert(schema.assets)
      .values([{ ...picture, userId: owner }, { ...picture, userId: other }])
      .returning({ id: schema.assets.id });
    const ines = await svc.createEntry(owner, { kind: "character", projectId: bookA, data: { role: "Keeper", portraitAssetId: mine.id } });
    await expect(svc.updateEntry(owner, ines.id, { data: { portraitAssetId: theirs.id } })).rejects.toMatchObject({ code: "invalid" });
    const removed = await svc.updateEntry(owner, ines.id, { data: { portraitAssetId: null } });
    expect(removed.data).toEqual({ role: "Keeper", portraitAssetId: null });
  });

  it("keeps the longest note whole", async () => {
    const note = await svc.createEntry(owner, { kind: "note", projectId: bookA });
    const body = "海".repeat(200_000);
    expect((await svc.updateEntry(owner, note.id, { body })).body).toBe(body);
  });

  it("lists pinned entries first", async () => {
    const plain = await svc.createEntry(owner, { kind: "note", projectId: null, title: "Plain" });
    const pinned = await svc.createEntry(owner, { kind: "note", projectId: null, title: "Pinned", pinned: true });
    const titles = (await svc.listEntries(owner, null, "note")).map((e) => e.id);
    expect(titles.indexOf(pinned.id)).toBeLessThan(titles.indexOf(plain.id));
  });
});
