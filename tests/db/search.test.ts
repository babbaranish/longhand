import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { YJS_FIELD } from "@/lib/types";
import { db } from "@/server/db";
import { documentVersions, user } from "@/server/db/schema";
import { createNode, updateNode } from "@/server/services/nodes";
import { writeState } from "@/server/services/documents";
import { createProject } from "@/server/services/projects";
import { replaceInProject, searchProject } from "@/server/services/search";

const DAY = "2026-12-20";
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
      writeState(tx, { userId, nodeId: first, projectId, state: stateOf("The cat sat.", "Another cat."), day: DAY }),
    );
    await db().transaction((tx) =>
      writeState(tx, { userId, nodeId: second, projectId, state: stateOf("No match here."), day: DAY }),
    );
  });

  afterAll(async () => {
    await db().delete(user).where(eq(user.id, userId));
  });

  it("returns hits in reading order with counts and excerpts", async () => {
    const hits = await searchProject(userId, projectId, { query: "cat", ...options });
    expect(hits.map((hit) => [hit.nodeId, hit.count])).toEqual([[first, 2]]);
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
    const versions = await db().select().from(documentVersions).where(eq(documentVersions.nodeId, first));
    expect(versions.map((version) => version.kind)).toContain("before_replace");
    expect(await searchProject(userId, projectId, { query: "dog", ...options })).toHaveLength(1);
  });

  it("gives not_found for a chapter id that is not in this project", async () => {
    await expect(
      replaceInProject(userId, projectId, { query: "dog", ...options, replacement: "cat", nodeIds: [randomUUID()], day: DAY }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("gives not_found for a deleted chapter", async () => {
    await updateNode(userId, second, { deleted: true });
    await expect(
      replaceInProject(userId, projectId, { query: "match", ...options, replacement: "x", nodeIds: [second], day: DAY }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
