import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { moveNode as moveShown, placeNode } from "@/components/workspace/tree-updates";
import type { Place } from "@/lib/outline";
import { childrenOf, flatten, plotsOf } from "@/lib/tree";
import type { NodeKind, Section, TreeNode } from "@/lib/types";
import { type Db, schema } from "@/server/db";
import { emptyState } from "@/server/manuscript/yjs";
import type * as Nodes from "@/server/services/nodes";

// Runs only against a disposable test database. Never point this at the real one.
describe.skipIf(!process.env.TEST_DATABASE_URL)("nodes", () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  let pool: Pool;
  let testDb: Db;
  let service: typeof Nodes;
  let book: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    testDb = drizzle(pool, { schema });
    // db() reuses this instance, so the services run against the test database.
    (globalThis as unknown as { longhandDb?: unknown }).longhandDb = testDb;
    service = await import("@/server/services/nodes");
    await testDb.insert(schema.user).values([
      { id: owner, name: "Owner", email: `${owner}@test.invalid` },
      { id: stranger, name: "Stranger", email: `${stranger}@test.invalid` },
    ]);
  });

  beforeEach(async () => {
    [{ id: book }] = await testDb.insert(schema.projects).values({ userId: owner, title: "Book" }).returning({ id: schema.projects.id });
  });

  afterAll(async () => {
    await pool.query(`delete from "user" where id = any($1)`, [[owner, stranger]]);
    await pool.end();
  });

  const add = (kind: NodeKind, title: string, parentId: string | null = null, index?: number, section: Section = "body") =>
    service.createNode(owner, { projectId: book, parentId, section, kind, title, index });
  const tree = () => service.getTree(owner, book);
  const draftsOf = (nodeId: string) => testDb.select().from(schema.documents).where(eq(schema.documents.nodeId, nodeId));
  const bookWords = async () =>
    (await testDb.select({ words: schema.projects.wordCount }).from(schema.projects).where(eq(schema.projects.id, book)))[0].words;

  /** Every place with its text and its plot points in order, by title. */
  const shape = (nodes: TreeNode[]) => {
    const names = (list: TreeNode[]) => list.map((n) => n.title).join(" ");
    return [null, ...flatten(nodes)].map((n) => `${n?.title ?? "top"}: ${names(childrenOf(nodes, n?.id ?? null, "body"))} | ${names(plotsOf(nodes, n?.id ?? null))}`);
  };
  const write = async (id: string, words: number) => {
    await testDb.update(schema.documents).set({ plainText: `${words} words`, wordCount: words }).where(eq(schema.documents.id, id));
    await testDb.update(schema.nodes).set({ wordCount: words }).where(eq(schema.nodes.id, id));
  };

  it("creates the first draft with the node, and none for kinds without text", async () => {
    const act = await add("act", "Act");
    const chapter = await add("chapter", "One", act.id);
    const scene = await add("scene", "Scene", chapter.id);
    const page = await add("page", "Preface", null, undefined, "front");
    const plot = await add("plot", "Twist", chapter.id);
    for (const node of [chapter, scene, page]) {
      expect(node).toMatchObject({ documentId: node.id, notes: "", status: null });
      expect(await draftsOf(node.id)).toMatchObject([{ id: node.id, isPrimary: true, wordCount: 0, deletedAt: null }]);
    }
    for (const node of [act, plot]) {
      expect(node.documentId).toBeNull();
      expect(await draftsOf(node.id)).toEqual([]);
    }
    expect((await tree()).find((n) => n.id === scene.id)?.documentId).toBe(scene.id);
  });

  it("refuses places that are not allowed", async () => {
    const act = await add("act", "Act");
    const chapter = await add("chapter", "One", act.id);
    const scene = await add("scene", "Scene", chapter.id);
    const plot = await add("plot", "Twist");
    await expect(add("part", "Part", act.id)).rejects.toMatchObject({ code: "invalid" });
    await expect(add("plot", "Plot", scene.id)).rejects.toMatchObject({ code: "invalid" });
    await expect(add("plot", "Plot", null, undefined, "front")).rejects.toMatchObject({ code: "invalid" });
    await expect(add("scene", "Scene", plot.id)).rejects.toMatchObject({ code: "invalid" });
    await expect(service.moveNode(owner, chapter.id, { parentId: plot.id, section: "body", index: 0 })).rejects.toMatchObject({ code: "invalid" });
    await expect(service.updateNode(stranger, chapter.id, { notes: "x" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses to replace a summary or notes the writer has not seen", async () => {
    const { id } = await add("chapter", "One");
    const edit = (notes: string, was: string) => service.updateNode(owner, id, { notes, was: { notes: was } });
    expect(await edit("Rain", "")).toMatchObject({ notes: "Rain" });
    await expect(service.updateNode(owner, id, { notes: "Sun", title: "Two", was: { notes: "" } })).rejects.toMatchObject({ code: "conflict" });
    expect(await service.updateNode(owner, id, { status: "done", was: { notes: "" } })).toMatchObject({ notes: "Rain", title: "One" });
    // The same text again, after an answer that got lost.
    expect(await edit("Rain", "")).toMatchObject({ notes: "Rain" });
    expect(await edit("Sun", "Rain")).toMatchObject({ notes: "Sun" });
    const both = await Promise.allSettled([edit("A", "Sun"), edit("B", "Sun")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("stores summary, notes and status, and can clear the status", async () => {
    const chapter = await add("chapter", "One");
    const edited = await service.updateNode(owner, chapter.id, { description: "She leaves.", notes: "Rain", status: "done" });
    expect(edited).toMatchObject({ description: "She leaves.", notes: "Rain", status: "done", title: "One", documentId: chapter.id });
    expect(await service.updateNode(owner, chapter.id, { status: null })).toMatchObject({ status: null, notes: "Rain" });
  });

  it("gives every index the same meaning as the browser", async () => {
    const act = await add("act", "A");
    const part = await add("part", "P");
    const one = await add("chapter", "1", act.id);
    const two = await add("chapter", "2", act.id);
    const loose = await add("chapter", "3");
    const scene = await add("scene", "s", one.id);
    await add("scene", "t", one.id);
    const x = await add("plot", "x");
    const y = await add("plot", "y");
    const z = await add("plot", "z", act.id);
    await add("plot", "w", act.id);
    // Deleted siblings leave gaps in the positions, which must not count.
    await service.updateNode(owner, (await add("chapter", "gone", act.id, 1)).id, { deleted: true });
    await service.updateNode(owner, (await add("plot", "gone", null, 1)).id, { deleted: true });

    const body = (parentId: string | null, index: number): Place => ({ parentId, section: "body", index });
    const moves: [TreeNode, Place][] = [
      [two, body(act.id, 0)], [one, body(act.id, 1)], [loose, body(act.id, 1)], [two, body(null, 1)], [two, body(part.id, 0)],
      [act, body(null, 1)], [act, body(null, 0)], [scene, body(two.id, 0)], [y, body(null, 0)], [x, body(act.id, 1)],
      [z, body(act.id, 2)], [z, body(one.id, 0)], [y, body(one.id, 99)], [z, body(null, 0)], [loose, body(null, 99)],
    ];
    for (const [node, place] of moves) {
      const shown = moveShown(await tree(), node.id, place);
      expect(shape(await service.moveNode(owner, node.id, place)), `${node.title} to ${place.index}`).toEqual(shape(shown));
    }

    for (const [kind, parentId, index] of [["chapter", act.id, 1], ["plot", act.id, 0], ["plot", null, 1], ["act", null, 1]] as const) {
      const before = await tree();
      const made = await add(kind, `new ${kind}`, parentId, index);
      expect(shape(await tree())).toEqual(shape(placeNode(before, made, made.position)));
    }
  });

  it("deletes and restores an act with everything inside, like a part", async () => {
    const act = await add("act", "A");
    const chapter = await add("chapter", "1", act.id);
    await add("scene", "s", chapter.id);
    const plot = await add("plot", "x", act.id);
    await add("plot", "y", chapter.id);
    await add("plot", "loose");
    await write(chapter.id, 12);
    const before = shape(await tree());

    await service.updateNode(owner, act.id, { deleted: true });
    expect(shape(await tree())).toEqual(["top:  | loose"]);
    expect(await bookWords()).toBe(0);
    await service.updateNode(owner, act.id, { deleted: false });
    expect(shape(await tree())).toEqual(before);
    expect(await bookWords()).toBe(12);

    // Without its act, a plot point comes back at the top level, among the plot points there.
    await service.updateNode(owner, act.id, { deleted: true });
    await service.updateNode(owner, plot.id, { deleted: false });
    const left = plotsOf(await tree(), null);
    expect(left.map((n) => n.title).sort()).toEqual(["loose", "x"]);
    expect(left.map((n) => n.position)).toEqual([0, 1]);
  });

  it("duplicates only the primary drafts, with summary, notes, status and plot points", async () => {
    const act = await add("act", "A");
    const chapter = await add("chapter", "1", act.id);
    const scene = await add("scene", "s", chapter.id);
    await add("plot", "x", chapter.id);
    await add("chapter", "after");
    await service.updateNode(owner, chapter.id, { description: "Sum", notes: "Note", status: "revising" });
    await write(scene.id, 5);
    // The second draft is the primary one, so the first is not copied.
    await write(chapter.id, 100);
    await testDb.update(schema.documents).set({ isPrimary: false }).where(eq(schema.documents.id, chapter.id));
    const [second] = await testDb.insert(schema.documents)
      .values({ nodeId: chapter.id, name: "Second", isPrimary: true, state: emptyState(), plainText: "second text", wordCount: 20 })
      .returning();
    await testDb.update(schema.nodes).set({ wordCount: 20 }).where(eq(schema.nodes.id, chapter.id));
    expect((await tree()).find((n) => n.id === chapter.id)?.documentId).toBe(second.id);

    const after = await service.duplicateNode(owner, act.id);
    expect(childrenOf(after, null, "body").map((n) => n.title)).toEqual(["A", "A (copy)", "after"]);
    const copy = childrenOf(after, null, "body")[1];
    const [copied] = childrenOf(after, copy.id, "body");
    expect(copied).toMatchObject({ title: "1", description: "Sum", notes: "Note", status: "revising", wordCount: 20, documentId: copied.id });
    expect(plotsOf(after, copied.id).map((n) => n.title)).toEqual(["x"]);
    expect(await draftsOf(copied.id)).toMatchObject([{ id: copied.id, isPrimary: true, plainText: "second text", wordCount: 20 }]);
    expect(await bookWords()).toBe(50);

    // A copied plot point goes right after the original.
    const withPlot = await service.duplicateNode(owner, plotsOf(after, copied.id)[0].id);
    expect(plotsOf(withPlot, copied.id).map((n) => n.title)).toEqual(["x", "x (copy)"]);
    const primaries = await testDb.select().from(schema.documents)
      .where(and(eq(schema.documents.nodeId, chapter.id), eq(schema.documents.isPrimary, true)));
    expect(primaries).toHaveLength(1);
  });
});
