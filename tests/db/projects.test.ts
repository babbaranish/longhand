import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { documents, goals, user } from "@/server/db/schema";
import { getProject, createProject, listProjects, updateProject } from "@/server/services/projects";
import { createNode, duplicateNode, getTree, listDeletedNodes, moveNode, updateNode } from "@/server/services/nodes";

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("books, chapters and scenes", () => {
  const owner = randomUUID();
  const stranger = randomUUID();

  beforeAll(async () => {
    // env() reads these on the first query, so they are set before any service call.
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= "test-only-secret-that-is-long-enough-1234";
    process.env.SETUP_CODE ??= "test-only-setup-code-1234567";
    process.env.DATA_DIR ??= "/tmp/longhand-test";
    await db()
      .insert(user)
      .values([
        { id: owner, name: "Owner", email: `${owner}@test.invalid` },
        { id: stranger, name: "Stranger", email: `${stranger}@test.invalid` },
      ]);
  });

  afterAll(async () => {
    // Cascades to every project, node and document the tests made.
    await db().delete(user).where(inArray(user.id, [owner, stranger]));
  });

  it("creates a book with one body chapter and no user id in the response", async () => {
    const book = await createProject(owner, { title: "Long Road" });
    expect(book).not.toHaveProperty("userId");
    expect(book.title).toBe("Long Road");
    const tree = await getTree(owner, book.id);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ title: "Chapter 1", kind: "chapter", section: "body", position: 0, parentId: null });
  });

  it("keeps positions in order after creating and moving chapters", async () => {
    const book = await createProject(owner, { title: "Ordering" });
    const [first] = await getTree(owner, book.id);
    const second = await createNode(owner, { projectId: book.id, parentId: null, section: "body", kind: "chapter", title: "B" });
    const third = await createNode(owner, { projectId: book.id, parentId: null, section: "body", kind: "chapter", title: "C", index: 0 });
    const titles = () => getTree(owner, book.id).then((t) => t.map((n) => n.title));
    expect(await titles()).toEqual(["C", "Chapter 1", "B"]);

    await moveNode(owner, second.id, { parentId: null, section: "body", index: 0 });
    expect(await titles()).toEqual(["B", "C", "Chapter 1"]);

    const tree = await getTree(owner, book.id);
    expect(tree.map((n) => n.position)).toEqual([0, 1, 2]);
    expect(tree.map((n) => n.id)).toContain(first.id);
    expect(tree.map((n) => n.id)).toContain(third.id);
  });

  it("deletes a part with its children and restores them together", async () => {
    const book = await createProject(owner, { title: "Parts" });
    const part = await createNode(owner, { projectId: book.id, parentId: null, section: "body", kind: "part", title: "Part I" });
    const chapter = await createNode(owner, { projectId: book.id, parentId: part.id, section: "body", kind: "chapter", title: "Ch" });
    await createNode(owner, { projectId: book.id, parentId: chapter.id, section: "body", kind: "scene", title: "Scene" });

    await updateNode(owner, part.id, { deleted: true });
    const live = await getTree(owner, book.id);
    expect(live.map((n) => n.title)).toEqual(["Chapter 1"]);
    expect((await listDeletedNodes(owner, book.id)).map((n) => n.title).sort()).toEqual(["Ch", "Part I", "Scene"]);

    await updateNode(owner, part.id, { deleted: false });
    const titles = (await getTree(owner, book.id)).map((n) => n.title);
    expect(titles.sort()).toEqual(["Ch", "Chapter 1", "Part I", "Scene"]);
    expect(await listDeletedNodes(owner, book.id)).toEqual([]);
  });

  it("restores a deleted scene by bringing back its chapter, and a chapter to top level when the part is gone", async () => {
    const book = await createProject(owner, { title: "Restore" });
    const part = await createNode(owner, { projectId: book.id, parentId: null, section: "body", kind: "part", title: "P" });
    const chapter = await createNode(owner, { projectId: book.id, parentId: part.id, section: "body", kind: "chapter", title: "C" });
    const scene = await createNode(owner, { projectId: book.id, parentId: chapter.id, section: "body", kind: "scene", title: "S" });

    await updateNode(owner, part.id, { deleted: true });
    // The chapter is deleted with the part, so restoring the scene brings the chapter back.
    await updateNode(owner, scene.id, { deleted: false });
    const restored = await getTree(owner, book.id);
    const byTitle = Object.fromEntries(restored.map((n) => [n.title, n]));
    expect(byTitle.S?.parentId).toBe(chapter.id);
    expect(byTitle.C?.parentId).toBeNull();
    expect(byTitle.P).toBeUndefined();
  });

  it("duplicates a chapter with its scenes and text, placed after the original", async () => {
    const book = await createProject(owner, { title: "Copy" });
    const chapter = await createNode(owner, { projectId: book.id, parentId: null, section: "body", kind: "chapter", title: "Dup" });
    await createNode(owner, { projectId: book.id, parentId: chapter.id, section: "body", kind: "scene", title: "Beat" });
    await db()
      .update(documents)
      .set({ state: new Uint8Array([1, 2, 3]), plainText: "Hello there", revision: 5 })
      .where(eq(documents.id, chapter.id));

    await duplicateNode(owner, chapter.id);
    const tree = await getTree(owner, book.id);
    expect(tree.filter((n) => n.parentId === null).map((n) => n.title)).toEqual(["Chapter 1", "Dup", "Dup (copy)"]);
    const copy = tree.find((n) => n.title === "Dup (copy)");
    expect(copy).toBeDefined();
    expect(tree.filter((n) => n.parentId === copy?.id).map((n) => n.title)).toEqual(["Beat"]);

    const copyTexts = await db().select().from(documents).where(inArray(documents.nodeId, [copy?.id ?? ""]));
    expect(copyTexts).toHaveLength(1);
    expect(copyTexts[0]).toMatchObject({ plainText: "Hello there", revision: 0 });
  });

  it("hides another user's book and chapter as not found", async () => {
    const book = await createProject(owner, { title: "Private" });
    const [chapter] = await getTree(owner, book.id);
    await expect(getProject(stranger, book.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(getTree(stranger, book.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateNode(stranger, chapter.id, { title: "x" })).rejects.toMatchObject({ code: "not_found" });
    await expect(updateProject(stranger, book.id, { title: "x" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("merges front matter key by key, so overlapping edits to different fields both survive", async () => {
    const book = await createProject(owner, { title: "Merge" });
    await Promise.all([
      updateProject(owner, book.id, { frontMatter: { author: "Ann" } }),
      updateProject(owner, book.id, { frontMatter: { copyright: "2026" } }),
    ]);
    expect((await getProject(owner, book.id)).frontMatter).toEqual({ author: "Ann", copyright: "2026" });

    // An empty string is a cleared field, not a missing one.
    await updateProject(owner, book.id, { frontMatter: { author: "" } });
    expect((await getProject(owner, book.id)).frontMatter).toEqual({ author: "", copyright: "2026" });
  });

  it("gives the save that lands last the latest time, also when it was asked for first", async () => {
    const book = await createProject(owner, { title: "Two saves" });
    const second = await updateProject(owner, book.id, { genre: "Gothic" });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(second.updatedAt) - 5_000 });
    const first = await updateProject(owner, book.id, { status: "editing" }).finally(() => vi.useRealTimers());
    expect(first).toMatchObject({ genre: "Gothic", status: "editing" });
    expect(first.updatedAt > second.updatedAt).toBe(true);
  });

  it("refuses to replace a long text the writer has not seen, and saves nothing else then", async () => {
    const { id } = await createProject(owner, { title: "Seen" });
    await updateProject(owner, id, { synopsis: "Rain", was: { synopsis: "" } });
    await expect(updateProject(owner, id, { synopsis: "Sun", title: "Other", was: { synopsis: "" } })).rejects.toMatchObject({ code: "conflict" });
    expect(await getProject(owner, id)).toMatchObject({ synopsis: "Rain", title: "Seen" });
    // The same text again, after an answer that got lost.
    await updateProject(owner, id, { synopsis: "Rain", was: { synopsis: "" } });
    expect(await updateProject(owner, id, { synopsis: "Sun", was: { synopsis: "Rain" } })).toMatchObject({ synopsis: "Sun" });

    // A front matter text that was never filled in counts as empty.
    await updateProject(owner, id, { frontMatter: { dedication: "To Ann" }, was: { frontMatter: { dedication: "" } } });
    await expect(updateProject(owner, id, { frontMatter: { dedication: "To Bo" }, was: { frontMatter: { dedication: "" } } }))
      .rejects.toMatchObject({ code: "conflict" });
    await expect(updateProject(stranger, id, { synopsis: "x", was: { synopsis: "Sun" } })).rejects.toMatchObject({ code: "not_found" });

    // Of two windows that started from the same text, one is told.
    const both = await Promise.allSettled(["One", "Two"].map((synopsis) => updateProject(owner, id, { synopsis, was: { synopsis: "Sun" } })));
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("creates the first chapter with its primary draft, and a goal only with a target", async () => {
    const plain = await createProject(owner, { title: "Plain" });
    const [chapter] = await getTree(owner, plain.id);
    expect(await db().select().from(documents).where(eq(documents.nodeId, chapter.id))).toMatchObject([
      { id: chapter.id, isPrimary: true, wordCount: 0 },
    ]);
    const bookGoals = (id: string) => db().select().from(goals).where(and(eq(goals.projectId, id), eq(goals.kind, "book")));
    expect(await bookGoals(plain.id)).toHaveLength(0);
    await updateProject(owner, plain.id, { targetWords: 50_000 });
    await updateProject(owner, plain.id, { targetWords: 60_000 });
    expect(await bookGoals(plain.id)).toHaveLength(1);
    expect(await bookGoals((await createProject(owner, { title: "Aimed", targetWords: 1_000 })).id)).toHaveLength(1);
  });

  it("counts live chapters only, in every place a book is returned", async () => {
    const book = await createProject(owner, { title: "Counted" });
    expect(book.chapterCount).toBe(1);
    const place = { projectId: book.id, parentId: null, section: "body" as const };
    const part = await createNode(owner, { ...place, kind: "part", title: "P" });
    const inside = await createNode(owner, { ...place, parentId: part.id, kind: "chapter", title: "In" });
    await createNode(owner, { ...place, parentId: inside.id, kind: "scene", title: "S" });
    const cut = await createNode(owner, { ...place, kind: "chapter", title: "Cut" });
    await updateNode(owner, cut.id, { deleted: true });
    expect((await getProject(owner, book.id)).chapterCount).toBe(2);
    expect((await updateProject(owner, book.id, { genre: "Sea" })).chapterCount).toBe(2);
    expect((await listProjects(owner, { view: "active" })).find((p) => p.id === book.id)?.chapterCount).toBe(2);
    expect(book).not.toHaveProperty("sourceId");
  });

  it("lists every state with all, and only the writer's own books", async () => {
    const archived = await createProject(owner, { title: "Put away" });
    const deleted = await createProject(owner, { title: "Thrown out" });
    const foreign = await createProject(stranger, { title: "Not yours" });
    const moved = await updateProject(owner, archived.id, { archived: true });
    await updateProject(owner, deleted.id, { deleted: true });
    // Putting a book away is not an edit.
    expect(moved.updatedAt).toBe(archived.updatedAt);
    const all = (await listProjects(owner, { view: "all" })).map((p) => p.id);
    expect(all).toEqual(expect.arrayContaining([archived.id, deleted.id]));
    expect(all).not.toContain(foreign.id);
    const active = (await listProjects(owner, { view: "active" })).map((p) => p.id);
    expect(active).not.toContain(archived.id);
    expect(active).not.toContain(deleted.id);
  });

  it("hides a deleted book until it is restored", async () => {
    const book = await createProject(owner, { title: "Gone" });
    await updateProject(owner, book.id, { deleted: true });
    await expect(getProject(owner, book.id)).rejects.toMatchObject({ code: "not_found" });
    await updateProject(owner, book.id, { deleted: false });
    expect((await getProject(owner, book.id)).deletedAt).toBeNull();
  });
});
