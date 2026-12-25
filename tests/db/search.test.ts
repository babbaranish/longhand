import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";
import { db } from "@/server/db";
import { documents, documentVersions, user, writingDays } from "@/server/db/schema";
import { appendText } from "@/server/manuscript/yjs";
import { createNode, updateNode } from "@/server/services/nodes";
import { writeState } from "@/server/services/documents";
import { createProject } from "@/server/services/projects";
import { replaceInProject, searchProject, undoReplaceInProject } from "@/server/services/search";

// Longhand only counts words for a day close to now.
const DAY = new Date().toISOString().slice(0, 10);
const options = { matchCase: false, wholeWord: true };

/** A chapter state with one paragraph per string, built the way the editor stores it. */
function stateOf(...paragraphs: string[]) {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(YJS_FIELD);
  for (const text of paragraphs) {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    fragment.push([paragraph]);
  }
  return Y.encodeStateAsUpdate(doc);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("search and replace", () => {
  const userId = `search-${randomUUID()}`;
  let projectId = "";
  let first = "";
  let second = "";

  beforeAll(async () => {
    await db().insert(user).values({ id: userId, name: "Search test", email: `${userId}@example.test` });
    projectId = (await createProject(userId, { title: "Search test book" })).id;
    const chapter = (title: string) =>
      createNode(userId, { projectId, parentId: null, section: "body", kind: "chapter", title });
    first = (await chapter("First")).id;
    second = (await chapter("Second")).id;
    await db().transaction((tx) =>
      writeState(tx, { userId, documentId: first, state: stateOf("The cat sat.", "Another cat."), day: DAY }),
    );
    await db().transaction((tx) =>
      writeState(tx, { userId, documentId: second, state: stateOf("No match here."), day: DAY }),
    );
  });

  afterAll(async () => {
    await db().delete(user).where(eq(user.id, userId));
  });

  it("returns hits in reading order with counts and excerpts", async () => {
    const hits = await searchProject(userId, projectId, { query: "cat", ...options });
    expect(hits.map((hit) => [hit.nodeId, hit.count])).toEqual([[first, 2]]);
    expect(hits[0].documentId).toBe(first);
    const [excerpt] = hits[0].excerpts;
    expect(excerpt.text.slice(excerpt.start, excerpt.end)).toBe("cat");
  });

  it("replaces in every listed chapter that matches and keeps a version of each", async () => {
    const result = await replaceInProject(userId, projectId, {
      query: "cat",
      ...options,
      replacement: "dog",
      nodeIds: [first, second],
      day: DAY,
    });
    expect(result).toEqual({ changes: 2, nodeIds: [first] });
    const versions = await db().select().from(documentVersions).where(eq(documentVersions.documentId, first));
    expect(versions.map((version) => version.kind)).toContain("before_replace");
    expect(await searchProject(userId, projectId, { query: "dog", ...options })).toHaveLength(1);
  });

  it("gives not_found for a chapter id that is not in this project", async () => {
    await expect(
      replaceInProject(userId, projectId, { query: "dog", ...options, replacement: "cat", nodeIds: [randomUUID()], day: DAY }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  describe("undoing a replace", () => {
    const stateNow = async (id: string) => (await db().select().from(documents).where(eq(documents.id, id)))[0];
    const kinds = async (id: string) =>
      (await db().select().from(documentVersions).where(eq(documentVersions.documentId, id))).map((version) => version.kind);
    const dayNow = async (id: string) => {
      const [row] = await db()
        .select()
        .from(writingDays)
        .where(and(eq(writingDays.projectId, id), eq(writingDays.day, DAY)));
      return { net: row.wordsAdded - row.wordsRemoved, added: row.wordsAdded };
    };
    /** A book of chapters with these paragraphs, all of them written on DAY. */
    async function bookOf(...chapters: string[][]) {
      const book = (await createProject(userId, { title: "Undo" })).id;
      const ids: string[] = [];
      for (const paragraphs of chapters) {
        const { id } = await createNode(userId, { projectId: book, parentId: null, section: "body", kind: "chapter", title: "" });
        await db().transaction((tx) => writeState(tx, { userId, documentId: id, state: stateOf(...paragraphs), day: DAY }));
        ids.push(id);
      }
      return { book, ids };
    }
    const what = { query: "the old captain", ...options, replacement: "the skipper", day: DAY };

    it("keeps capitals, then puts back exactly the chapters it changed", async () => {
      const text = "The old captain slept. Then the old captain woke. THE OLD CAPTAIN!";
      const { book, ids } = await bookOf([text, "Untouched."], ["Nobody here."], ["The old captain."]);
      const written = await dayNow(book);
      const { changes, nodeIds } = await replaceInProject(userId, book, { ...what, nodeIds: ids });
      expect(changes).toBe(4);
      expect(new Set(nodeIds)).toEqual(new Set([ids[0], ids[2]]));
      expect((await stateNow(ids[0])).plainText).toContain("The skipper slept. Then the skipper woke. THE SKIPPER!");

      const untouched = await stateNow(ids[1]);
      const undone = await undoReplaceInProject(userId, book, { ...what, nodeIds });
      expect(new Set(undone.nodeIds)).toEqual(new Set(nodeIds));
      expect((await stateNow(ids[0])).plainText).toContain(text);
      expect((await stateNow(ids[2])).plainText).toBe("The old captain.");
      expect((await stateNow(ids[1])).revision).toBe(untouched.revision);
      expect(await kinds(ids[0])).toEqual(expect.arrayContaining(["before_replace", "before_restore"]));
      // The words that came back were written before.
      expect(await dayNow(book)).toEqual(written);

      // A second try, after the answer to the first was lost, says the same and writes nothing.
      const { revision } = await stateNow(ids[0]);
      expect((await undoReplaceInProject(userId, book, { ...what, nodeIds })).nodeIds).toHaveLength(2);
      expect((await stateNow(ids[0])).revision).toBe(revision);
    });

    it("does not count as writing when the replace added words", async () => {
      const { book, ids } = await bookOf(["One cat. Two cat."]);
      const written = await dayNow(book);
      const longer = { ...what, query: "cat", replacement: "very old cat", nodeIds: ids };
      await replaceInProject(userId, book, longer);
      const replaced = await dayNow(book);
      expect(replaced.net).toBe(written.net + 4);
      await undoReplaceInProject(userId, book, longer);
      expect(await dayNow(book)).toEqual({ net: written.net, added: replaced.added });
    });

    it("leaves out a chapter that was changed since, with its newer words", async () => {
      const { book, ids } = await bookOf(["The old captain."], ["The old captain."]);
      await replaceInProject(userId, book, { ...what, nodeIds: ids });
      const { state } = await stateNow(ids[0]);
      const newer = appendText(state, ["Newer words."]);
      await db().transaction((tx) => writeState(tx, { userId, documentId: ids[0], state: newer, day: DAY }));
      expect(await undoReplaceInProject(userId, book, { ...what, nodeIds: ids })).toEqual({ nodeIds: [ids[1]] });
      expect((await stateNow(ids[0])).plainText).toBe("The skipper.\n\nNewer words.");
      expect((await stateNow(ids[1])).plainText).toBe("The old captain.");
    });

    it("leaves out deleted chapters, chapters it never changed and those of another book", async () => {
      const { book, ids } = await bookOf(["The old captain."], ["The skipper."]);
      const other = await bookOf(["The old captain."]);
      await replaceInProject(userId, book, { ...what, nodeIds: [ids[0]] });
      await replaceInProject(userId, other.book, { ...what, nodeIds: other.ids });
      await updateNode(userId, ids[0], { deleted: true });
      const nodeIds = [...ids, ...other.ids, randomUUID()];
      expect(await undoReplaceInProject(userId, book, { ...what, nodeIds })).toEqual({ nodeIds: [] });
      expect((await stateNow(other.ids[0])).plainText).toBe("The skipper.");
    });

    it("gives not_found to another user and changes nothing", async () => {
      const { book, ids } = await bookOf(["The old captain."]);
      await replaceInProject(userId, book, { ...what, nodeIds: ids });
      await expect(undoReplaceInProject(`other-${userId}`, book, { ...what, nodeIds: ids })).rejects.toMatchObject({
        code: "not_found",
      });
      expect((await stateNow(ids[0])).plainText).toBe("The skipper.");
    });
  });

  it("gives not_found for a deleted chapter", async () => {
    await updateNode(userId, second, { deleted: true });
    await expect(
      replaceInProject(userId, projectId, { query: "match", ...options, replacement: "x", nodeIds: [second], day: DAY }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
