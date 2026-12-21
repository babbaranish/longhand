import "server-only";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { TEXT_KINDS, type Draft, type TreeNode } from "@/lib/types";
import type { draftCreate, draftUpdate } from "@/lib/validation";
import { db, type Tx } from "@/server/db";
import { documents, projects } from "@/server/db/schema";
import { AppError, notFound } from "@/server/errors";
import { emptyState } from "@/server/manuscript/yjs";
import { countDrafts, lockDocument, storeNodeWords } from "./documents";
import { assertNode } from "./nodes";

const MAX_DRAFTS = 50;

const info = {
  id: documents.id,
  nodeId: documents.nodeId,
  name: documents.name,
  isPrimary: documents.isPrimary,
  wordCount: documents.wordCount,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
};
const toDraft = (row: Omit<Draft, "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date }): Draft => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Every chapter, scene and page gets this with its own row. The id is the node's, so browsers that know only the node still sync. */
export async function firstDraft(
  tx: Tx,
  nodeId: string,
  from: { state: Uint8Array; plainText: string; wordCount: number } = { state: emptyState(), plainText: "", wordCount: 0 },
): Promise<void> {
  const { state, plainText, wordCount } = from;
  await tx.insert(documents).values({ id: nodeId, nodeId, isPrimary: true, state, plainText, wordCount });
}

/** The drafts of a chapter, or the ones that were deleted from it, newest deletion first. */
export async function listDrafts(userId: string, nodeId: string, deleted = false): Promise<Draft[]> {
  await assertNode(userId, nodeId);
  const rows = await db()
    .select(info)
    .from(documents)
    .where(and(eq(documents.nodeId, nodeId), deleted ? isNotNull(documents.deletedAt) : isNull(documents.deletedAt)))
    .orderBy(...(deleted ? [desc(documents.deletedAt)] : [desc(documents.isPrimary), asc(documents.createdAt)]), asc(documents.id));
  return rows.map(toDraft);
}

/** Text that is copied was written before, so a new draft adds nothing to the day's words. */
export async function createDraft(userId: string, nodeId: string, input: z.output<typeof draftCreate>): Promise<Draft> {
  return db().transaction(async (tx) => {
    const { kind, projectId } = await assertNode(userId, nodeId, tx);
    if (!TEXT_KINDS.includes(kind)) throw new AppError("invalid", "Only chapters, scenes and pages can have drafts.");
    // The same first lock as saving and tree changes, so the count below holds and the copied text is complete.
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");
    await assertRoom(tx, nodeId);

    let from = { state: emptyState(), plainText: "", wordCount: 0 };
    if (input.copyOf) {
      const [source] = await tx
        .select({ state: documents.state, plainText: documents.plainText, wordCount: documents.wordCount })
        .from(documents)
        .where(and(eq(documents.id, input.copyOf), eq(documents.nodeId, nodeId), isNull(documents.deletedAt)));
      if (!source) throw notFound("The draft to copy");
      from = source;
    }
    const [row] = await tx.insert(documents).values({ nodeId, name: input.name, ...from }).returning(info);
    return toDraft(row);
  });
}

/** Renames a draft, makes it the primary one, deletes it or brings it back. */
export async function updateDraft(
  userId: string,
  documentId: string,
  input: z.output<typeof draftUpdate>,
  offset?: number,
): Promise<{ draft: Draft; node: TreeNode; projectWordCount: number }> {
  return db().transaction(async (tx) => {
    const current = await lockDocument(tx, userId, documentId);
    const { nodeId, projectId } = current;
    // Deleted drafts can only be restored, not edited.
    if (current.deletedAt && input.deleted !== false) throw notFound("This draft");
    if (input.deleted && (current.isPrimary || input.isPrimary)) {
      throw new AppError("invalid", "The primary draft cannot be deleted. Make another draft primary first.");
    }
    if (current.deletedAt) await assertRoom(tx, nodeId);

    const now = new Date();
    let { projectWordCount } = current;
    if (input.isPrimary && !current.isPrimary) {
      await tx
        .update(documents)
        .set({ isPrimary: false })
        .where(and(eq(documents.nodeId, nodeId), eq(documents.isPrimary, true)));
      projectWordCount = await storeNodeWords(tx, { projectId, nodeId, wordCount: current.wordCount }, now);
    }
    // updated_at is left alone: it says when the text was last stored.
    const [row] = await tx
      .update(documents)
      .set({
        name: input.name ?? current.name,
        isPrimary: input.isPrimary ?? current.isPrimary,
        deletedAt: input.deleted ? now : null,
      })
      .where(eq(documents.id, documentId))
      .returning(info);
    if (input.deleted || current.deletedAt) {
      await countDrafts(tx, { userId, projectId, offset }, eq(documents.id, documentId), input.deleted === true);
    }
    // Last, so that it carries the new totals. It refuses a deleted chapter, which undoes all of the above.
    return { draft: toDraft(row), node: await assertNode(userId, nodeId, tx), projectWordCount };
  });
}

async function assertRoom(tx: Tx, nodeId: string) {
  const live = await tx.$count(documents, and(eq(documents.nodeId, nodeId), isNull(documents.deletedAt)));
  if (live >= MAX_DRAFTS) {
    throw new AppError("invalid", `A chapter can have ${MAX_DRAFTS} drafts. Delete one you no longer need, then try again.`);
  }
}
