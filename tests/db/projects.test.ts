import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { documents, user } from "@/server/db/schema";
import { getProject, createProject, updateProject } from "@/server/services/projects";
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
    await db().insert(documents).values({ nodeId: chapter.id, state: new Uint8Array([1, 2, 3]), plainText: "Hello there", revision: 5 });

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

  it("hides a deleted book until it is restored", async () => {
    const book = await createProject(owner, { title: "Gone" });
    await updateProject(owner, book.id, { deleted: true });
    await expect(getProject(owner, book.id)).rejects.toMatchObject({ code: "not_found" });
    await updateProject(owner, book.id, { deleted: false });
    expect((await getProject(owner, book.id)).deletedAt).toBeNull();
  });
});
