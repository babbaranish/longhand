import { randomUUID } from "node:crypto";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { canPlace, siblingsOf } from "@/lib/tree";
import { TEXT_KINDS, type NodeKind, type Section, type TreeNode } from "@/lib/types";
import type { nodeCreate, nodeMove, nodeUpdate } from "@/lib/validation";
import { db, type Db, type Tx } from "../db";
import { documents, nodes, projects } from "../db/schema";
import { AppError, notFound } from "../errors";
import { countDrafts } from "./documents";
import { firstDraft } from "./drafts";
import { getProject } from "./projects";
import { refuseUnseen } from "./unseen";

/** A node with the id of its primary draft. */
type NodeRow = typeof nodes.$inferSelect & { documentId: string | null };
type Executor = Db | Tx;

const nodeColumns = { ...getTableColumns(nodes), documentId: documents.id };
const itsPrimary = and(eq(documents.nodeId, nodes.id), documents.isPrimary);

function toNode(row: NodeRow): TreeNode {
  return {
    id: row.id,
    projectId: row.projectId,
    parentId: row.parentId,
    section: row.section,
    kind: row.kind,
    title: row.title,
    description: row.description,
    notes: row.notes,
    status: row.status,
    position: row.position,
    wordCount: row.wordCount,
    documentId: row.documentId,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every tree change locks the project row first, so two edits cannot renumber the same siblings at once. */
async function lockProject(tx: Tx, userId: string, projectId: string) {
  const [row] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .for("update");
  if (!row) throw notFound("This book");
}

/** Finds a node in one of the writer's books. Deleted nodes are returned too: callers decide what they allow. */
async function loadNode(executor: Executor, userId: string, nodeId: string): Promise<NodeRow> {
  const [row] = await executor
    .select(nodeColumns)
    .from(nodes)
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .leftJoin(documents, itsPrimary)
    .where(and(eq(nodes.id, nodeId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .limit(1);
  if (!row) throw notFound("This chapter");
  return row;
}

/** Every node of a book, deleted ones included, for working out the tree in memory. */
async function loadProjectNodes(tx: Tx, projectId: string): Promise<NodeRow[]> {
  return tx.select(nodeColumns).from(nodes).leftJoin(documents, itsPrimary).where(eq(nodes.projectId, projectId));
}

const live = (all: NodeRow[]) => all.filter((n) => !n.deletedAt);

/** Every descendant of a node, deleted ones included. */
function subtree(all: NodeRow[], rootId: string): NodeRow[] {
  const out: NodeRow[] = [];
  const walk = (id: string) => {
    for (const child of all.filter((n) => n.parentId === id)) {
      out.push(child);
      walk(child.id);
    }
  };
  walk(rootId);
  return out;
}

/** Sets positions to 0..n in the given order. Only rows whose position changes are written. */
async function renumber(tx: Tx, ordered: Pick<NodeRow, "id" | "position">[]) {
  for (const [position, row] of ordered.entries()) {
    if (row.position !== position) await tx.update(nodes).set({ position }).where(eq(nodes.id, row.id));
  }
}

/** Word count of the book is the sum over live nodes. */
async function refresh(tx: Tx, projectId: string) {
  const [{ total }] = await tx
    .select({ total: sql<number>`coalesce(sum(${nodes.wordCount}), 0)::int` })
    .from(nodes)
    .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt)));
  await tx.update(projects).set({ wordCount: total, updatedAt: new Date() }).where(eq(projects.id, projectId));
}

function assertPlacement(kind: NodeKind, section: Section, parent: NodeRow | null) {
  if (parent && (parent.deletedAt || parent.section !== section)) {
    throw new AppError("invalid", "That place is not available.");
  }
  if (!canPlace(kind, parent?.kind ?? null, section)) {
    throw new AppError("invalid", "That item cannot go in that place.");
  }
}

/** Nodes shown in the tree (or the trash), for a book the writer owns. */
async function listNodes(userId: string, projectId: string, deleted: boolean): Promise<TreeNode[]> {
  const rows = await db()
    .select(nodeColumns)
    .from(nodes)
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .leftJoin(documents, itsPrimary)
    .where(
      and(
        eq(nodes.projectId, projectId),
        eq(projects.userId, userId),
        isNull(projects.deletedAt),
        deleted ? isNotNull(nodes.deletedAt) : isNull(nodes.deletedAt),
      ),
    )
    .orderBy(asc(nodes.section), sql`${nodes.parentId} asc nulls first`, asc(nodes.position));
  return rows.map(toNode);
}

export async function getTree(userId: string, projectId: string): Promise<TreeNode[]> {
  await getProject(userId, projectId);
  return listNodes(userId, projectId, false);
}

export async function listDeletedNodes(userId: string, projectId: string): Promise<TreeNode[]> {
  await getProject(userId, projectId);
  return listNodes(userId, projectId, true);
}

/** Live node in one of the writer's books, or not_found. */
export async function assertNode(userId: string, nodeId: string, executor: Executor = db()): Promise<TreeNode> {
  const row = await loadNode(executor, userId, nodeId);
  if (row.deletedAt) throw notFound("This chapter");
  return toNode(row);
}

export async function createNode(userId: string, input: z.output<typeof nodeCreate>): Promise<TreeNode> {
  return db().transaction(async (tx) => {
    await lockProject(tx, userId, input.projectId);
    const parent = input.parentId ? await loadNode(tx, userId, input.parentId) : null;
    if (parent && parent.projectId !== input.projectId) throw new AppError("invalid", "That place is not available.");
    assertPlacement(input.kind, input.section, parent);

    const siblings = siblingsOf(live(await loadProjectNodes(tx, input.projectId)), parent?.id ?? null, input.section, input.kind);
    const index = Math.min(input.index ?? siblings.length, siblings.length);
    const [row] = await tx
      .insert(nodes)
      .values({
        projectId: input.projectId,
        parentId: parent?.id ?? null,
        section: input.section,
        kind: input.kind,
        title: input.title,
        position: index,
      })
      .returning();
    const hasText = TEXT_KINDS.includes(row.kind);
    if (hasText) await firstDraft(tx, row.id);
    await renumber(tx, [...siblings.slice(0, index), row, ...siblings.slice(index)]);
    await refresh(tx, input.projectId);
    return toNode({ ...row, documentId: hasText ? row.id : null });
  });
}

/** Changes title, summary, notes, status and deletion. Deleting hides the node and its live children with one timestamp. */
export async function updateNode(
  userId: string,
  nodeId: string,
  input: z.output<typeof nodeUpdate>,
  offset?: number,
): Promise<TreeNode> {
  const { deleted, was, ...fields } = input;
  const { projectId } = await loadNode(db(), userId, nodeId);
  return db().transaction(async (tx) => {
    await lockProject(tx, userId, projectId);
    const node = await loadNode(tx, userId, nodeId);
    // Deleted nodes can only be restored, not edited.
    if (node.deletedAt && deleted !== false) throw notFound("This chapter");
    refuseUnseen(node, fields, was);

    const now = new Date();
    const count = (ids: string[], gone: boolean) =>
      countDrafts(tx, { userId, projectId, offset }, and(inArray(nodes.id, ids), isNull(documents.deletedAt)), gone);
    if (deleted === true) {
      const all = await loadProjectNodes(tx, projectId);
      const ids = [node.id, ...subtree(all, node.id).filter((n) => !n.deletedAt).map((n) => n.id)];
      await tx.update(nodes).set({ deletedAt: now, updatedAt: now }).where(inArray(nodes.id, ids));
      await count(ids, true);
      await refresh(tx, projectId);
    } else if (deleted === false && node.deletedAt) {
      await count(await restore(tx, await loadProjectNodes(tx, projectId), node), false);
      await refresh(tx, projectId);
    }

    const [row] = await tx
      .update(nodes)
      .set({ ...fields, updatedAt: now })
      .where(eq(nodes.id, node.id))
      .returning();
    return toNode({ ...row, documentId: node.documentId });
  });
}

/**
 * Brings back a node and the children deleted with it (same timestamp). A parent that is still deleted comes back
 * too, unless the node can sit at top level. Returns the ids of all that came back.
 */
async function restore(tx: Tx, all: NodeRow[], node: NodeRow): Promise<string[]> {
  const byId = new Map(all.map((n) => [n.id, n]));
  const revived = new Map<string, NodeRow>();
  const revive = (row: NodeRow) => {
    if (revived.has(row.id)) return;
    let parentId = row.parentId;
    const parent = parentId ? byId.get(parentId) : undefined;
    if (parent?.deletedAt) {
      if (canPlace(row.kind, null, row.section)) parentId = null;
      else revive(parent);
    }
    revived.set(row.id, { ...row, parentId, deletedAt: null });
  };
  revive(node);

  const ts = node.deletedAt?.getTime();
  for (const child of subtree(all, node.id)) {
    if (child.deletedAt?.getTime() === ts) revived.set(child.id, { ...child, deletedAt: null });
  }

  const now = new Date();
  for (const row of revived.values()) {
    await tx.update(nodes).set({ parentId: row.parentId, deletedAt: null, updatedAt: now }).where(eq(nodes.id, row.id));
  }

  // Put restored nodes back among their live siblings, by where they were.
  const final = all.map((n) => revived.get(n.id) ?? n);
  const groups = new Map([...revived.values()].map((r) => [`${r.parentId}|${r.section}|${r.kind === "plot"}`, r] as const));
  for (const r of groups.values()) await renumber(tx, siblingsOf(live(final), r.parentId, r.section, r.kind));
  return [...revived.keys()];
}

export async function moveNode(userId: string, nodeId: string, input: z.output<typeof nodeMove>): Promise<TreeNode[]> {
  const { projectId } = await loadNode(db(), userId, nodeId);
  await db().transaction(async (tx) => {
    await lockProject(tx, userId, projectId);
    const node = await loadNode(tx, userId, nodeId);
    if (node.deletedAt) throw notFound("This chapter");

    const parent = input.parentId ? await loadNode(tx, userId, input.parentId) : null;
    if (parent && (parent.projectId !== projectId || parent.deletedAt)) {
      throw new AppError("invalid", "That place is not available.");
    }
    assertPlacement(node.kind, input.section, parent);

    const all = await loadProjectNodes(tx, projectId);
    const others = live(all).filter((n) => n.id !== node.id);
    const byId = new Map(all.map((n) => [n.id, n]));
    for (let cursor = parent?.id ?? null; cursor; cursor = byId.get(cursor)?.parentId ?? null) {
      if (cursor === node.id) throw new AppError("invalid", "An item cannot be moved inside itself.");
    }

    const parentId = parent?.id ?? null;
    const sameGroup = node.parentId === parentId && node.section === input.section;
    const target = siblingsOf(others, parentId, input.section, node.kind);
    const index = Math.min(input.index, target.length);
    const moved = { ...node, parentId, section: input.section };

    await tx
      .update(nodes)
      .set({ parentId, section: input.section, updatedAt: new Date() })
      .where(eq(nodes.id, node.id));
    if (!sameGroup) {
      await renumber(tx, siblingsOf(others, node.parentId, node.section, node.kind));
    }
    await renumber(tx, [...target.slice(0, index), moved, ...target.slice(index)]);
    await refresh(tx, projectId);
  });
  return getTree(userId, projectId);
}

export async function duplicateNode(userId: string, nodeId: string): Promise<TreeNode[]> {
  const { projectId } = await loadNode(db(), userId, nodeId);
  await db().transaction(async (tx) => {
    await lockProject(tx, userId, projectId);
    const node = await loadNode(tx, userId, nodeId);
    if (node.deletedAt) throw notFound("This chapter");

    const all = await loadProjectNodes(tx, projectId);
    // Parents come before their children, so each copy's parent id is known when it is built.
    const source = [node, ...subtree(all, node.id).filter((n) => !n.deletedAt)];
    const copies = source.map((src) => ({ id: randomUUID(), src }));
    const newId = new Map(copies.map((c) => [c.src.id, c.id]));

    const texts = await tx
      .select()
      .from(documents)
      .where(and(inArray(documents.nodeId, source.map((n) => n.id)), documents.isPrimary));
    const textOf = new Map(texts.map((text) => [text.nodeId, text]));

    await tx.insert(nodes).values(
      copies.map(({ id, src }) => ({
        id,
        projectId,
        parentId: src.id === node.id ? node.parentId : (newId.get(src.parentId ?? "") ?? null),
        section: src.section,
        kind: src.kind,
        // One without a title goes on being named by its number.
        title: src.id === node.id && src.title ? `${src.title} (copy)` : src.title,
        description: src.description,
        notes: src.notes,
        status: src.status,
        position: src.position,
        wordCount: textOf.get(src.id)?.wordCount ?? 0,
      })),
    );

    for (const { id, src } of copies) {
      const text = textOf.get(src.id);
      if (text) await firstDraft(tx, id, text);
    }

    const top = copies[0];
    const siblings = siblingsOf(live(all), node.parentId, node.section, node.kind);
    const index = siblings.findIndex((s) => s.id === node.id) + 1;
    await renumber(tx, [
      ...siblings.slice(0, index),
      { id: top.id, position: top.src.position },
      ...siblings.slice(index),
    ]);
    await refresh(tx, projectId);
  });
  return getTree(userId, projectId);
}
