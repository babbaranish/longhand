import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fromBase64 } from "@/lib/base64";
import { putComment, readComments } from "@/lib/comments/comments";
import type { NodeKind } from "@/lib/types";
import { localDay } from "@/lib/words";
import { db, schema } from "@/server/db";
import { toPlainText } from "@/server/manuscript/yjs";
import { getDocument, readStates, syncDocument } from "@/server/services/documents";
import { createDraft, firstDraft, listDrafts, updateDraft } from "@/server/services/drafts";
import { replaceInProject, searchProject } from "@/server/services/search";
import { createVersion, getVersionText, listVersions, restoreVersion } from "@/server/services/versions";
import { body, client, p, stateOf, textIn, write } from "../manuscript/helpers";

const { documents, nodes, projects, user, writingDays } = schema;

describe.skipIf(!process.env.TEST_DATABASE_URL)("drafts", () => {
  const owner = randomUUID();
  const other = randomUUID();
  const day = localDay();
  const missing = { code: "not_found" };
  let book: string;
  let chapter: string;

  beforeAll(async () => {
    await db().insert(user).values([owner, other].map((id) => ({ id, name: "Writer", email: `${id}@test.invalid` })));
  });
  beforeEach(async () => {
    [{ id: book }] = await db().insert(projects).values({ userId: owner, title: "Book" }).returning();
    chapter = await addNode("chapter");
    await firstText("First text here.");
  });
  afterAll(async () => {
    for (const id of [owner, other]) await db().delete(user).where(eq(user.id, id));
  });

  async function addNode(kind: NodeKind) {
    const [{ id }] = await db().insert(nodes).values({ projectId: book, kind, position: 0 }).returning();
    if (kind === "chapter") await db().transaction((tx) => firstDraft(tx, id));
    return id;
  }
  async function save(window: Y.Doc, documentId: string) {
    const result = await syncDocument(owner, documentId, { update: stateOf(window), stateVector: Y.encodeStateVector(window), day });
    Y.applyUpdate(window, result.update);
    return result;
  }
  const firstText = (text: string) => save(write(client(), p(text)), chapter);
  const load = async (documentId: string) => client(fromBase64((await getDocument(owner, documentId)).state));
  const saved = async (documentId: string) => toPlainText(stateOf(await load(documentId)));
  const totals = async () => {
    const [row] = await db()
      .select({ node: nodes.wordCount, book: projects.wordCount })
      .from(nodes).innerJoin(projects, eq(projects.id, nodes.projectId)).where(eq(nodes.id, chapter));
    return [row.node, row.book];
  };
  const added = async () =>
    (await db().select().from(writingDays).where(eq(writingDays.projectId, book))).map((row) => row.wordsAdded);
  const primaries = async () =>
    (await db().select().from(documents).where(and(eq(documents.nodeId, chapter), eq(documents.isPrimary, true)))).map((row) => row.id);

  it("starts with one primary draft that has the chapter's id", async () => {
    expect(await listDrafts(owner, chapter)).toMatchObject([
      { id: chapter, nodeId: chapter, name: "First draft", isPrimary: true, wordCount: 3 },
    ]);
  });

  it("creates a blank draft, or a copy with its comments, without counting words for the day", async () => {
    const window = await load(chapter);
    const id = randomUUID();
    putComment(window, { id, text: "Which one?", quote: "First", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: null });
    await save(window, chapter);

    const blank = await createDraft(owner, chapter, { name: "Blank" });
    const copy = await createDraft(owner, chapter, { name: "Copy", copyOf: chapter });
    expect(blank).toMatchObject({ nodeId: chapter, name: "Blank", isPrimary: false, wordCount: 0 });
    expect(copy).toMatchObject({ nodeId: chapter, name: "Copy", isPrimary: false, wordCount: 3 });
    expect(await saved(blank.id)).toBe("");
    expect(await saved(copy.id)).toBe("First text here.");
    expect(readComments(await load(copy.id)).get(id)?.text).toBe("Which one?");
    expect((await listDrafts(owner, chapter)).map((draft) => draft.name)).toEqual(["First draft", "Blank", "Copy"]);
    expect(await added()).toEqual([3]);
    expect(await totals()).toEqual([3, 3]);
  });

  it("never changes another draft, its versions or the totals when one is edited", async () => {
    await createVersion(owner, chapter, "Kept");
    const before = await getDocument(owner, chapter);
    const { id } = await createDraft(owner, chapter, { name: "Second", copyOf: chapter });
    expect(await listVersions(owner, id)).toEqual([]);

    const window = write(await load(id), p("Two more."));
    expect(await save(window, id)).toMatchObject({ wordCount: 5, projectWordCount: 3, today: { project: 5 } });
    const named = await createVersion(owner, id, "Mine");
    expect(named).toMatchObject({ documentId: id, name: "Mine", wordCount: 5 });
    body(window).delete(0, 1);
    await save(window, id);
    await restoreVersion(owner, named.id, day);

    expect(await saved(id)).toBe("First text here.\n\nTwo more.");
    expect(await getDocument(owner, chapter)).toEqual(before);
    expect((await listVersions(owner, chapter)).map((version) => version.name)).toEqual(["Kept"]);
    expect(await totals()).toEqual([3, 3]);

    // And the other way round.
    const versions = await listVersions(owner, id);
    await save(write(await load(chapter), p("Back to the first.")), chapter);
    expect(await saved(id)).toBe("First text here.\n\nTwo more.");
    expect(await listVersions(owner, id)).toEqual(versions);
    expect(await totals()).toEqual([7, 7]);
  });

  it("keeps words that arrive late with the draft they were written in", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second", copyOf: chapter });
    const window = await load(id);
    const stale = client(stateOf(window));
    body(window).delete(0, 1);
    await save(window, id);
    textIn(stale, 0).insert(16, " Typed late.");
    await save(stale, id);
    const late = (await listVersions(owner, id)).filter((version) => version.kind === "named");
    expect(late).toHaveLength(1);
    expect((await getVersionText(owner, late[0].id)).text).toContain("Typed late.");
    expect(await listVersions(owner, chapter)).toEqual([]);
  });

  it("moves the totals with the primary draft, both ways, and writes no words for the day", async () => {
    const neighbour = await addNode("chapter");
    await save(write(client(), p("Ten.")), neighbour);
    const { id } = await createDraft(owner, chapter, { name: "Second" });
    await save(write(client(), p("Only five words are here.")), id);
    expect(await totals()).toEqual([3, 4]);
    const before = await added();

    expect(await updateDraft(owner, id, { isPrimary: true })).toMatchObject({
      draft: { id, isPrimary: true, wordCount: 5 },
      node: { id: chapter, documentId: id, wordCount: 5 },
      projectWordCount: 6,
    });
    expect(await primaries()).toEqual([id]);
    expect(await totals()).toEqual([5, 6]);
    expect((await listDrafts(owner, chapter))[0].id).toBe(id);

    expect(await updateDraft(owner, chapter, { isPrimary: true })).toMatchObject({ node: { documentId: chapter }, projectWordCount: 4 });
    expect(await totals()).toEqual([3, 4]);
    expect(await added()).toEqual(before);
  });

  it("still saves a window that knows only the chapter's id into the first draft", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second" });
    await updateDraft(owner, id, { isPrimary: true });
    const window = write(await load(chapter), p("From an old window."));
    expect(await save(window, chapter)).toMatchObject({ wordCount: 7, projectWordCount: 0 });
    expect(await saved(chapter)).toContain("From an old window.");
    expect(await saved(id)).toBe("");
    expect(await totals()).toEqual([0, 0]);
  });

  it("uses only the primary draft for exports, search and replace", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second", copyOf: chapter });
    await save(write(await load(id), p("A hidden zebra.")), id);
    const versions = await listVersions(owner, id);
    const find = (query: string) => searchProject(owner, book, { query, matchCase: false, wholeWord: true });
    const replace = (query: string) =>
      replaceInProject(owner, book, { query, matchCase: false, wholeWord: true, replacement: "new", nodeIds: [chapter], day });

    expect(toPlainText((await readStates(owner, book)).get(chapter)!)).toBe("First text here.");
    expect(await find("zebra")).toEqual([]);
    expect(await find("text")).toMatchObject([{ nodeId: chapter, count: 1 }]);
    expect(await replace("zebra")).toEqual({ changes: 0, nodeIds: [] });
    expect(await replace("text")).toEqual({ changes: 1, nodeIds: [chapter] });
    expect(await saved(chapter)).toBe("First new here.");
    expect(await saved(id)).toBe("First text here.\n\nA hidden zebra.");
    expect((await listVersions(owner, chapter)).map((version) => version.kind)).toEqual(["before_replace"]);
    expect(await listVersions(owner, id)).toEqual(versions);

    await updateDraft(owner, id, { isPrimary: true });
    expect(toPlainText((await readStates(owner, book)).get(chapter)!)).toContain("zebra");
    expect(await find("zebra")).toMatchObject([{ nodeId: chapter, count: 1 }]);
    expect(await find("new")).toEqual([]);
  });

  it("renames, deletes and restores a draft, and can still save one that is deleted", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second" });
    const { savedAt } = await getDocument(owner, id);
    expect((await updateDraft(owner, id, { name: "Darker" })).draft.name).toBe("Darker");
    expect((await getDocument(owner, id)).savedAt).toBe(savedAt);

    await updateDraft(owner, id, { deleted: true });
    expect((await listDrafts(owner, chapter)).map((draft) => draft.id)).toEqual([chapter]);
    await expect(getDocument(owner, id)).rejects.toMatchObject(missing);
    await expect(updateDraft(owner, id, { name: "x" })).rejects.toMatchObject(missing);
    await expect(updateDraft(owner, id, { isPrimary: true })).rejects.toMatchObject(missing);
    await expect(createDraft(owner, chapter, { name: "x", copyOf: id })).rejects.toMatchObject(missing);
    // The window that still has it open hears that it is deleted, and where to find it.
    expect(await save(write(client(), p("Still open.")), id)).toMatchObject({ wordCount: 2, projectWordCount: 3, deleted: true });
    expect(await listDrafts(owner, chapter, true)).toMatchObject([{ id, name: "Darker", wordCount: 2 }]);
    expect((await save(write(client(), p("First.")), chapter)).deleted).toBeUndefined();

    expect((await updateDraft(owner, id, { deleted: false })).draft).toMatchObject({ name: "Darker", wordCount: 2 });
    expect(await saved(id)).toBe("Still open.");
    expect(await listDrafts(owner, chapter, true)).toEqual([]);

    await db().update(schema.nodes).set({ deletedAt: new Date() }).where(eq(schema.nodes.id, chapter));
    expect(await save(write(client(), p("The chapter too.")), id)).toMatchObject({ deleted: true });

    // The book too, whose chapters and drafts are not marked themselves.
    await db().update(schema.nodes).set({ deletedAt: null }).where(eq(schema.nodes.id, chapter));
    const book = eq(schema.projects.id, (await db().select().from(schema.nodes).where(eq(schema.nodes.id, chapter)))[0].projectId);
    expect((await save(write(client(), p("Back.")), id)).deleted).toBeUndefined();
    await db().update(schema.projects).set({ deletedAt: new Date() }).where(book);
    expect(await save(write(client(), p("In a deleted book.")), id)).toMatchObject({ deleted: true });
    const [stored] = await db().select().from(schema.documents).where(eq(schema.documents.id, id));
    expect(stored.plainText).toContain("In a deleted book.");
    await db().update(schema.projects).set({ deletedAt: null }).where(book);
    expect((await save(write(client(), p("And back.")), id)).deleted).toBeUndefined();
  });

  it("refuses to delete the primary draft", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second" });
    await expect(updateDraft(owner, chapter, { deleted: true })).rejects.toMatchObject({ code: "invalid" });
    await expect(updateDraft(owner, id, { isPrimary: true, deleted: true })).rejects.toMatchObject({ code: "invalid" });
    expect(await primaries()).toEqual([chapter]);
  });

  it("finds no draft of another writer, another chapter, a deleted chapter or a part", async () => {
    const { id } = await createDraft(owner, chapter, { name: "Second" });
    const input = { update: new Uint8Array(), stateVector: new Uint8Array([0]), day };
    await expect(listDrafts(other, chapter)).rejects.toMatchObject(missing);
    await expect(createDraft(other, chapter, { name: "x" })).rejects.toMatchObject(missing);
    await expect(updateDraft(other, id, { name: "x" })).rejects.toMatchObject(missing);
    await expect(getDocument(other, id)).rejects.toMatchObject(missing);
    await expect(syncDocument(other, id, input)).rejects.toMatchObject(missing);
    await expect(listVersions(other, id)).rejects.toMatchObject(missing);
    await expect(createVersion(other, id, "x")).rejects.toMatchObject(missing);

    await expect(createDraft(owner, await addNode("chapter"), { name: "x", copyOf: id })).rejects.toMatchObject(missing);
    await expect(createDraft(owner, await addNode("part"), { name: "x" })).rejects.toMatchObject({ code: "invalid" });

    await db().update(nodes).set({ deletedAt: new Date() }).where(eq(nodes.id, chapter));
    await expect(updateDraft(owner, id, { isPrimary: true })).rejects.toMatchObject(missing);
    expect(await primaries()).toEqual([chapter]);
  });

  it("keeps at most 50 drafts, also when two are made at once or one is restored", async () => {
    const rows = Array.from({ length: 48 }, (_, i) => ({ nodeId: chapter, name: `Draft ${i}`, state: new Uint8Array([0, 0]) }));
    const [spare] = await db().insert(documents).values({ ...rows[0], deletedAt: new Date() }).returning();
    await db().insert(documents).values(rows);
    const made = await Promise.allSettled([1, 2].map((n) => createDraft(owner, chapter, { name: `Last ${n}` })));
    expect(made.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await listDrafts(owner, chapter)).toHaveLength(50);
    await expect(updateDraft(owner, spare.id, { deleted: false })).rejects.toMatchObject({ code: "invalid" });
  });

  it("keeps one primary draft and true totals when everything happens at once", async () => {
    const made = await Promise.all(["A", "B", "C"].map((name) => createDraft(owner, chapter, { name })));
    const ids = [chapter, ...made.map((draft) => draft.id)];
    for (let round = 0; round < 5; round++) {
      await Promise.all(
        ids.flatMap((id, i) => [
          updateDraft(owner, id, { isPrimary: true }),
          save(write(client(), p("word ".repeat(i + 1))), id),
        ]),
      );
      const [id] = await primaries();
      expect(await primaries()).toHaveLength(1);
      const { wordCount } = await getDocument(owner, id);
      expect(await totals()).toEqual([wordCount, wordCount]);
    }
  });
});
