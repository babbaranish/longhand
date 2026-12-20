import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { type Db, db, schema, type Tx } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { getProject } from "@/server/services/projects";
import type { Entry, EntryData, EntryKind } from "@/lib/types";
import type { entryCreate, entryUpdate } from "@/lib/validation";

export type EntryCreate = z.output<typeof entryCreate>;
export type EntryUpdate = z.output<typeof entryUpdate>;

/** A note of 200,000 characters can take over 600 KB, and each character may be written as an escape in JSON. */
export const ENTRY_BYTES = 2 * 1024 * 1024;
const LIST_LIMIT = 2_000;
const DELETED_LIMIT = 200;
type Row = typeof schema.entries.$inferSelect;

function toEntry(row: Row, nodeIds: string[]): Entry {
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    title: row.title,
    body: row.body,
    data: row.data,
    tags: row.tags,
    pinned: row.pinned,
    nodeIds,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Adds nodeIds to many entries with one query for all their links. */
async function withNodeIds(rows: Row[]): Promise<Entry[]> {
  if (rows.length === 0) return [];
  const links = await db()
    .select({ entryId: schema.links.entryId, nodeId: schema.links.nodeId })
    .from(schema.links)
    .where(inArray(schema.links.entryId, rows.map((row) => row.id)));
  const byEntry = new Map<string, string[]>();
  for (const link of links) byEntry.set(link.entryId, [...(byEntry.get(link.entryId) ?? []), link.nodeId]);
  return rows.map((row) => toEntry(row, byEntry.get(row.id) ?? []));
}

async function assertBook(userId: string, projectId: string) {
  const project = await getProject(userId, projectId);
  if (!project) throw notFound("Book");
}

/**
 * Every linked chapter or scene must belong to the entry's own book. Deleted ones are allowed, so that a note
 * linked to a chapter that was later deleted can still be saved and unlinked.
 */
async function assertNodes(conn: Db | Tx, projectId: string | null, nodeIds: string[]) {
  if (nodeIds.length === 0) return;
  if (!projectId) throw new AppError("invalid", "Notes that are not tied to a book cannot link to chapters.");
  const found = await conn
    .select({ id: schema.nodes.id })
    .from(schema.nodes)
    .where(and(eq(schema.nodes.projectId, projectId), inArray(schema.nodes.id, nodeIds)));
  if (found.length !== nodeIds.length) {
    throw new AppError("invalid", "A linked chapter could not be found in this book.");
  }
}

/**
 * Keeps the saved text as its own entry, so an edit made to older text does not overwrite newer text.
 * Links are copied as they are saved. Nothing is checked, because the copy only holds what was already saved.
 */
async function keepCopy(tx: Tx, saved: Row) {
  const suffix = " (other copy)";
  const [copy] = await tx
    .insert(schema.entries)
    .values({
      userId: saved.userId,
      kind: saved.kind,
      projectId: saved.projectId,
      title: [...saved.title].slice(0, 300 - suffix.length).join("") + suffix,
      body: saved.body,
      data: saved.data,
      tags: saved.tags,
      pinned: false,
    })
    .returning({ id: schema.entries.id });
  const links = await tx
    .select({ nodeId: schema.links.nodeId })
    .from(schema.links)
    .where(eq(schema.links.entryId, saved.id));
  if (links.length > 0) {
    await tx.insert(schema.links).values(links.map((link) => ({ entryId: copy.id, nodeId: link.nodeId })));
  }
}

async function assertPortrait(conn: Db | Tx, userId: string, assetId: string) {
  const [asset] = await conn
    .select({ id: schema.assets.id })
    .from(schema.assets)
    .where(and(eq(schema.assets.id, assetId), eq(schema.assets.userId, userId)))
    .limit(1);
  if (!asset) throw new AppError("invalid", "The portrait image could not be found.");
}

/** The owner's entries of one book, or of no book when projectId is null. Every list starts here. */
function ownedIn(userId: string, projectId: string | null, kind?: EntryKind) {
  return and(
    eq(schema.entries.userId, userId),
    projectId ? eq(schema.entries.projectId, projectId) : isNull(schema.entries.projectId),
    kind ? eq(schema.entries.kind, kind) : undefined,
  );
}

/** Notes and characters for a book, or for no book when projectId is null. Pinned first, then newest. */
export async function listEntries(userId: string, projectId: string | null, kind?: EntryKind): Promise<Entry[]> {
  const rows = await db()
    .select()
    .from(schema.entries)
    .where(and(ownedIn(userId, projectId, kind), isNull(schema.entries.deletedAt)))
    .orderBy(desc(schema.entries.pinned), desc(schema.entries.updatedAt))
    .limit(LIST_LIMIT);
  return withNodeIds(rows);
}

/** Deleted notes and characters, most recently deleted first. Restoring one is `updateEntry` with `deleted: false`. */
export async function listDeletedEntries(userId: string, projectId: string | null, kind?: EntryKind): Promise<Entry[]> {
  const rows = await db()
    .select()
    .from(schema.entries)
    .where(and(ownedIn(userId, projectId, kind), isNotNull(schema.entries.deletedAt)))
    .orderBy(desc(schema.entries.deletedAt))
    .limit(DELETED_LIMIT);
  return withNodeIds(rows);
}

export async function createEntry(userId: string, input: EntryCreate): Promise<Entry> {
  const { projectId } = input;
  const nodeIds = [...new Set(input.nodeIds ?? [])];
  if (projectId) await assertBook(userId, projectId);
  await assertNodes(db(), projectId, nodeIds);
  if (input.data?.portraitAssetId) await assertPortrait(db(), userId, input.data.portraitAssetId);

  return db().transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.entries)
      .values({
        userId,
        kind: input.kind,
        projectId,
        title: input.title ?? "",
        body: input.body ?? "",
        data: input.data ?? {},
        tags: input.tags ?? [],
        pinned: input.pinned ?? false,
      })
      .returning();
    if (nodeIds.length > 0) {
      await tx.insert(schema.links).values(nodeIds.map((nodeId) => ({ entryId: row.id, nodeId })));
    }
    return toEntry(row, nodeIds);
  });
}

export async function updateEntry(userId: string, id: string, patch: EntryUpdate): Promise<Entry> {
  const row = await db().transaction(async (tx) => {
    // Row lock: overlapping saves and deletes run one after another, so none of them writes back stale fields.
    // Deleted entries stay findable so that `deleted: false` can restore them. Nothing else touches them.
    const [current] = await tx
      .select()
      .from(schema.entries)
      .where(and(eq(schema.entries.id, id), eq(schema.entries.userId, userId)))
      .limit(1)
      .for("update");
    if (!current || (current.deletedAt && patch.deleted !== false)) throw notFound("Entry");

    // An edit made to older text must not silently overwrite newer text saved from another device.
    // Any difference counts, not only a newer row: the server clock can be set back.
    const changesText =
      (patch.title !== undefined && patch.title !== current.title) ||
      (patch.body !== undefined && patch.body !== current.body) ||
      (patch.data !== undefined &&
        Object.entries(patch.data).some(([key, value]) => current.data[key as keyof EntryData] !== value));
    if (patch.basedOn && changesText && current.updatedAt.getTime() !== Date.parse(patch.basedOn)) {
      await keepCopy(tx, current);
    }

    // The book of an entry never changes, so links are checked against the saved one.
    const nodeIds = patch.nodeIds && [...new Set(patch.nodeIds)];
    if (nodeIds) await assertNodes(tx, current.projectId, nodeIds);
    if (patch.data?.portraitAssetId) await assertPortrait(tx, userId, patch.data.portraitAssetId);

    // Only the fields in the patch are written. Everything else keeps its value from the database.
    const set: Partial<typeof schema.entries.$inferInsert> = { updatedAt: new Date() };
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.body !== undefined) set.body = patch.body;
    if (patch.tags !== undefined) set.tags = patch.tags;
    if (patch.pinned !== undefined) set.pinned = patch.pinned;
    if (patch.data) set.data = { ...current.data, ...patch.data };
    if (patch.deleted !== undefined) set.deletedAt = patch.deleted ? new Date() : null;
    const [updated] = await tx.update(schema.entries).set(set).where(eq(schema.entries.id, id)).returning();

    if (nodeIds) {
      await tx.delete(schema.links).where(eq(schema.links.entryId, id));
      if (nodeIds.length > 0) {
        await tx.insert(schema.links).values(nodeIds.map((nodeId) => ({ entryId: id, nodeId })));
      }
    }
    return updated;
  });
  const [entry] = await withNodeIds([row]);
  return entry;
}
