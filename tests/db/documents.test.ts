import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fromBase64 } from "@/lib/base64";
import { putComment, readComments } from "@/lib/comments/comments";
import { localDay } from "@/lib/words";
import { type Db, schema } from "@/server/db";
import { emptyState, toPlainText } from "@/server/manuscript/yjs";
import type * as Documents from "@/server/services/documents";
import type * as Drafts from "@/server/services/drafts";
import type * as Versions from "@/server/services/versions";
import { body, client, el, p, stateOf, textIn, write } from "../manuscript/helpers";

// Runs only against a disposable test database. Never point this at the real one.
describe.skipIf(!process.env.TEST_DATABASE_URL)("documents and versions", () => {
  const owner = randomUUID();
  const other = randomUUID();
  const day = localDay();
  let pool: Pool;
  let testDb: Db;
  let docs: typeof Documents;
  let drafts: typeof Drafts;
  let versions: typeof Versions;
  let book: string;
  let chapter: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    testDb = drizzle(pool, { schema });
    // db() reuses this instance, so the services run against the test database.
    (globalThis as unknown as { longhandDb?: unknown }).longhandDb = testDb;
    docs = await import("@/server/services/documents");
    drafts = await import("@/server/services/drafts");
    versions = await import("@/server/services/versions");
    await testDb.insert(schema.user).values([
      { id: owner, name: "Owner", email: `${owner}@test.invalid` },
      { id: other, name: "Other", email: `${other}@test.invalid` },
    ]);
  });

  beforeEach(async () => {
    [{ id: book }] = await testDb.insert(schema.projects).values({ userId: owner, title: "Book" }).returning({ id: schema.projects.id });
    chapter = await addNode("chapter");
  });

  afterAll(async () => {
    // Deleting the users cascades to their books, chapters and versions.
    await pool.query(`delete from "user" where id = any($1)`, [[owner, other]]);
    await pool.end();
  });

  async function addNode(kind: "chapter" | "part") {
    const [{ id }] = await testDb.insert(schema.nodes).values({ projectId: book, kind, position: 0 }).returning({ id: schema.nodes.id });
    if (kind === "chapter") await testDb.transaction((tx) => drafts.firstDraft(tx, id));
    return id;
  }

  /** One window saving: sends everything it has and takes what it is missing. */
  async function save(window: Y.Doc, documentId = chapter) {
    const result = await docs.syncDocument(owner, documentId, { update: stateOf(window), stateVector: Y.encodeStateVector(window), day });
    Y.applyUpdate(window, result.update);
    return result;
  }
  const saved = async (documentId = chapter) => toPlainText(fromBase64((await docs.getDocument(owner, documentId)).state));
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
  const days = () => testDb.select().from(schema.writingDays).where(eq(schema.writingDays.projectId, book));
  const age = (minutes: number) =>
    pool.query(`update document_versions set created_at = created_at - make_interval(mins => $1) where document_id = $2`, [minutes, chapter]);

  it("gives an empty chapter before anything is saved", async () => {
    const doc = await docs.getDocument(owner, chapter);
    expect(fromBase64(doc.state)).toEqual(emptyState());
    expect(doc).toMatchObject({ documentId: chapter, nodeId: chapter, revision: 0, wordCount: 0 });
  });

  it("saves text and updates the chapter, the book and the day", async () => {
    const window = write(client(), p("One two three."));
    expect(await save(window)).toMatchObject({ revision: 1, wordCount: 3, projectWordCount: 3 });
    textIn(window, 0).delete(0, 4);
    expect(await save(window)).toMatchObject({ revision: 2, wordCount: 2, projectWordCount: 2 });
    expect(await saved()).toBe("two three.");
    expect(await days()).toMatchObject([{ day, wordsAdded: 3, wordsRemoved: 1 }]);
    const [project] = await testDb.select().from(schema.projects).where(eq(schema.projects.id, book));
    expect(project.wordCount).toBe(2);
  });

  it("answers with when it was saved and the day's words, for this book and for all", async () => {
    const writer = randomUUID();
    await testDb.insert(schema.user).values({ id: writer, name: "Writer", email: `${writer}@test.invalid` });
    const [a, b] = await testDb
      .insert(schema.projects).values([{ userId: writer, title: "A" }, { userId: writer, title: "B" }]).returning();
    const [x, y] = await testDb
      .insert(schema.nodes)
      .values([a, b].map(({ id }) => ({ projectId: id, kind: "chapter" as const, position: 0 })))
      .returning();
    for (const { id } of [x, y]) await testDb.transaction((tx) => drafts.firstDraft(tx, id));
    const send = (id: string, window: Y.Doc) =>
      docs.syncDocument(writer, id, { update: stateOf(window), stateVector: new Uint8Array([0]), day });

    const window = write(client(), p("One two."));
    expect((await send(x.id, window)).today).toEqual({ project: 2, all: 2 });
    const second = await send(y.id, write(client(), p("Three four five.")));
    expect(second.today).toEqual({ project: 3, all: 5 });
    expect(second.savedAt).toBe((await docs.getDocument(writer, y.id)).savedAt);
    expect((await send(x.id, window)).today).toEqual({ project: 2, all: 5 });
    await testDb.delete(schema.user).where(eq(schema.user.id, writer));
  });

  it("does not write when nothing is new", async () => {
    const window = write(client(), p("Once."));
    const { savedAt } = await save(window);
    expect(await save(window)).toMatchObject({ revision: 1, wordCount: 1, projectWordCount: 1, savedAt });
    const pulled = await docs.syncDocument(owner, chapter, { update: new Uint8Array(), stateVector: new Uint8Array([0]), day });
    expect(pulled.revision).toBe(1);
    expect(toPlainText(pulled.update)).toBe("Once.");
  });

  it("keeps the text of two windows that save at the same moment, even the first time", async () => {
    const windows = ["left", "right", "third", "fourth"].map((name) => write(client(), p(`From the ${name} window.`)));
    const results = await Promise.all(windows.map((window) => save(window)));
    expect(results.map((r) => r.revision).sort()).toEqual([1, 2, 3, 4]);
    const text = await saved();
    for (const name of ["left", "right", "third", "fourth"]) expect(text).toContain(`From the ${name} window.`);
    expect((await docs.getDocument(owner, chapter)).wordCount).toBe(16);
  });

  it("keeps a concurrent save even when writeState is given an older state", async () => {
    const window = write(client(), p("First."));
    await save(window);
    const stale = stateOf(window);
    await save(write(window, p("Second.")));
    await testDb.transaction((tx) => docs.writeState(tx, { userId: owner, documentId: chapter, state: stale, day }));
    expect(await saved()).toBe("First.\n\nSecond.");
  });

  it("still saves into a chapter that was deleted, without counting it in the book", async () => {
    const window = write(client(), p("Before."));
    await save(window);
    await testDb.update(schema.nodes).set({ deletedAt: new Date() }).where(eq(schema.nodes.id, chapter));
    write(window, p("After."));
    expect(await save(window)).toMatchObject({ wordCount: 2, projectWordCount: 0 });
    await testDb.update(schema.nodes).set({ deletedAt: null }).where(eq(schema.nodes.id, chapter));
    expect(await saved()).toBe("Before.\n\nAfter.");
  });

  it("refuses other people, parts and damaged updates", async () => {
    const window = write(client(), p("Mine."));
    await save(window);
    const { id } = await versions.createVersion(owner, chapter, "Mine");
    const input = { update: stateOf(window), stateVector: new Uint8Array([0]), day };
    const missing = { code: "not_found" };
    await expect(docs.getDocument(other, chapter)).rejects.toMatchObject(missing);
    await expect(docs.syncDocument(other, chapter, input)).rejects.toMatchObject(missing);
    await expect(versions.listVersions(other, chapter)).rejects.toMatchObject(missing);
    await expect(versions.createVersion(other, chapter, "x")).rejects.toMatchObject(missing);
    await expect(versions.getVersionText(other, id)).rejects.toMatchObject(missing);
    await expect(versions.restoreVersion(other, id, day)).rejects.toMatchObject(missing);
    expect((await docs.readStates(other, book)).size).toBe(0);
    expect((await docs.readStates(owner, book)).size).toBe(1);

    const part = await addNode("part");
    await expect(docs.getDocument(owner, part)).rejects.toMatchObject(missing);
    await expect(docs.syncDocument(owner, part, input)).rejects.toMatchObject(missing);
    await expect(docs.syncDocument(owner, randomUUID(), input)).rejects.toMatchObject(missing);
    await expect(
      docs.syncDocument(owner, chapter, { ...input, update: new Uint8Array([255, 255, 255]) }),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(await saved()).toBe("Mine.");
  });

  it("uses the server's date when the writer's is far off", async () => {
    const window = write(client(), p("Hello."));
    await docs.syncDocument(owner, chapter, { update: stateOf(window), stateVector: new Uint8Array([0]), day: "2001-01-01" });
    expect(await days()).toMatchObject([{ day }]);
  });

  it("keeps an automatic version every 10 minutes and before recent words are removed", async () => {
    const window = write(client(), p(words(400)));
    await save(window);
    expect(await versions.listVersions(owner, chapter)).toEqual([]);
    await save(write(window, p("More.")));
    expect(await versions.listVersions(owner, chapter)).toMatchObject([{ kind: "auto", wordCount: 400 }]);
    const recent = Array.from({ length: 30 }, (_, i) => `new${i}`).join(" ");
    await save(write(window, p(recent)));
    expect(await versions.listVersions(owner, chapter)).toHaveLength(1);

    // Bit by bit: the first removal keeps the text, the rest of it needs no more versions.
    const text = textIn(window, 2);
    for (let i = 0; i < 5; i++) {
      text.delete(0, 5);
      await save(window);
    }
    const list = await versions.listVersions(owner, chapter);
    expect(list).toMatchObject([{ kind: "auto", wordCount: 431 }, { kind: "auto", wordCount: 400 }]);
    expect((await versions.getVersionText(owner, list[0].id)).text).toContain(recent);

    await age(11);
    await save(write(window, p("Later.")));
    expect(await versions.listVersions(owner, chapter)).toHaveLength(3);
  });

  it("saves a comment on its own, without a version, words or a writing day", async () => {
    const window = write(client(), p("The ferry came in."));
    const { revision, wordCount } = await save(window);
    const before = await days();
    const id = "00000000-0000-4000-8000-00000000000a";
    textIn(window, 0).format(4, 5, { "comment--aaaaaaaa": { id } });
    putComment(window, { id, text: "Which one?", quote: "ferry", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: null });
    expect(await save(window)).toMatchObject({ revision: revision + 1, wordCount });
    const { state } = await docs.getDocument(owner, chapter);
    expect(readComments(client(fromBase64(state))).get(id)?.text).toBe("Which one?");
    expect(await saved()).toBe("The ferry came in.");
    expect(await versions.listVersions(owner, chapter)).toEqual([]);
    expect(await days()).toEqual(before);
  });

  it("keeps the comments through a restore", async () => {
    const window = write(client(), p("The ferry came in."));
    await save(window);
    const named = await versions.createVersion(owner, chapter, "Good");
    const id = "00000000-0000-4000-8000-00000000000a";
    putComment(window, { id, text: "Which one?", quote: "ferry", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: null });
    textIn(window, 0).insert(0, "Then ");
    await save(window);
    await versions.restoreVersion(owner, named.id, day);
    await save(window);
    expect(toPlainText(stateOf(window)).trim()).toBe("The ferry came in.");
    expect(await saved()).toBe("The ferry came in.");
    expect(readComments(window).get(id)?.text).toBe("Which one?");
  });

  it("is not held up, or set off on every save, by a version dated in the future", async () => {
    const window = write(client(), p("One."));
    await save(window);
    await save(write(window, p("Two.")));
    await age(-60 * 24);
    await save(write(window, p("Three.")));
    await save(write(window, p("Four.")));
    expect(await versions.listVersions(owner, chapter)).toHaveLength(2);
  });

  it("keeps late words for a paragraph that a restore removed, in one version", async () => {
    const window = write(client(), p("The old text."));
    await save(window);
    const { id } = await versions.createVersion(owner, chapter, "Old");
    textIn(window, 0).insert(4, "rewritten ");
    await save(window);
    const stale = client(stateOf(window));
    await versions.restoreVersion(owner, id, day);

    // Two saves that left before the first answer came back, each sent twice.
    for (const late of ["offline ", "and "]) {
      textIn(stale, 0).insert(4, late);
      const input = { update: stateOf(stale), stateVector: Y.encodeStateVector(stale), day };
      await docs.syncDocument(owner, chapter, input);
      await docs.syncDocument(owner, chapter, input);
    }
    expect(await saved()).toBe("The old text.");
    const list = await versions.listVersions(owner, chapter);
    const kept = list.filter((v) => v.name === "Late changes from another device");
    expect(kept).toMatchObject([{ kind: "named", wordCount: 6 }]);
    expect((await versions.getVersionText(owner, kept[0].id)).text).toBe("The and offline rewritten old text.");
  });

  const lateVersions = async () =>
    (await versions.listVersions(owner, chapter)).filter((v) => v.name === "Late changes from another device");
  const texts = (list: { id: string }[]) =>
    Promise.all(list.map(async ({ id }) => (await versions.getVersionText(owner, id)).text));

  it.each(["phone", "laptop"])("keeps a sentence typed into a paragraph another device removed, %s first", async (first) => {
    const start = write(client(), p("Opening."), p("He waited."), p("End."));
    await save(start);
    const phone = client(stateOf(start));
    const laptop = client(stateOf(start));
    textIn(phone, 1).insert(10, " The bell rang.");
    body(laptop).delete(1, 1);
    body(laptop).insert(1, [el("heading", [new Y.XmlText("He waited.")], { level: "2" })]);

    const order = first === "phone" ? [phone, laptop] : [laptop, phone];
    for (const window of [...order, ...order]) await save(window);

    expect(await saved()).toBe("Opening.\n\nHe waited.\n\nEnd.");
    const kept = await lateVersions();
    expect(kept).toMatchObject([{ kind: "named" }]);
    expect((await texts(kept))[0]).toContain("The bell rang.");
  });

  it("makes no late version when a device removes words it had seen", async () => {
    const phone = write(client(), p("Opening."), p("He waited."));
    await save(phone);
    const laptop = client();
    await save(laptop);
    body(laptop).delete(1, 1);
    await save(laptop);
    expect(await saved()).toBe("Opening.");
    expect(await lateVersions()).toEqual([]);
  });

  it("does not let a second late save erase the first from its version", async () => {
    const start = write(client(), p("First."), p("Second."), p("End."));
    body(start).delete(0, 1);
    await save(start);
    const { id } = await versions.createVersion(owner, chapter, "Without the first");
    body(start).insert(0, [p("First.")]);
    await save(start);
    const stale = client(stateOf(start));
    await versions.restoreVersion(owner, id, day);

    textIn(stale, 0).insert(6, " Late one.");
    await save(stale);
    const other = client(stateOf(stale));
    body(other).delete(0, 1);
    await save(other);
    textIn(stale, 0).insert(7, " Late two.");
    await save(stale);

    expect(await saved()).toBe("End.");
    const kept = await texts(await lateVersions());
    expect(kept).toHaveLength(2);
    expect(kept.join()).toContain("First. Late one.");
    expect(kept.join()).toContain("Second. Late two.");
  });

  it("asks for the whole chapter when the database went back in time", async () => {
    const window = write(client(), p("One."));
    expect(await save(window)).not.toHaveProperty("resend");
    textIn(window, 0).insert(4, " Two.");
    const confirmed = Y.encodeStateVector(window); // saved once, then lost with the newer database
    textIn(window, 0).insert(9, " Three.");
    const stateVector = Y.encodeStateVector(window);
    const update = Y.encodeStateAsUpdate(window, confirmed);
    expect(await docs.syncDocument(owner, chapter, { update, stateVector, day })).toMatchObject({ resend: true });
    expect(await save(window)).not.toHaveProperty("resend");
    expect(await saved()).toBe("One. Two. Three.");
  });

  it("prunes automatic versions only", async () => {
    const window = write(client(), p("Text."));
    await save(window);
    const old = (kind: "auto" | "named") => ({
      documentId: chapter, kind, state: emptyState(), wordCount: 0, createdAt: new Date(Date.UTC(2020, 0, 1, 10)),
    });
    await testDb.insert(schema.documentVersions).values([old("auto"), old("auto"), old("auto"), old("named"), old("named")]);
    await save(write(window, p("Again.")));
    const count = async (kind: "auto" | "named") =>
      (await testDb.select({ id: schema.documentVersions.id }).from(schema.documentVersions)
        .where(and(eq(schema.documentVersions.documentId, chapter), eq(schema.documentVersions.kind, kind)))).length;
    expect(await count("auto")).toBe(2); // the new one and one for that week in 2020
    expect(await count("named")).toBe(2);
  });

  it("restores a version, keeps what it replaced, and merges a window that missed it", async () => {
    const window = write(client(), p("The good version."));
    await save(window);
    const named = await versions.createVersion(owner, chapter, "Good");
    expect(named).toMatchObject({ kind: "named", name: "Good", wordCount: 3 });
    await save(write(window, p(words(300))));

    await versions.restoreVersion(owner, named.id, day);
    expect(await saved()).toBe("The good version.");
    const list = await versions.listVersions(owner, chapter);
    expect(list.map((v) => v.kind)).toEqual(["before_restore", "named"]);
    expect(list[0].wordCount).toBe(303);

    write(window, p("Typed offline."));
    await save(window);
    expect(await saved()).toBe("The good version.\n\nTyped offline.");

    await versions.restoreVersion(owner, list[0].id, day);
    expect(await saved()).toContain("w299");
  });

  it("can name a version of a chapter that has no text yet", async () => {
    const version = await versions.createVersion(owner, chapter, "Blank");
    expect(await versions.getVersionText(owner, version.id)).toEqual({ info: version, text: "" });
  });
});
