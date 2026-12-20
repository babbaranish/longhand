import "server-only";
import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { toBase64 } from "@/lib/base64";
import type { DocumentState, SyncResponse } from "@/lib/types";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, nodes, projects, writingDays } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { acceptDay, autoVersionsToPrune, needsAutoVersion } from "@/server/manuscript/policy";
import { diffFor, hiddenText, mergeUpdates, needsResend, removesText, sameText, toPlainText } from "@/server/manuscript/yjs";
import { keepLateWords, LATE_NAME, snapshot } from "./versions";

/** Old versions removed in one save at most, so that a save never has to wait for a long clean-up. */
const PRUNE_LIMIT = 200;

interface Saved {
  revision: number;
  wordCount: number;
  projectWordCount: number;
  savedAt: string;
}

/** Throws not_found unless this is a live draft of a live chapter in one of the writer's books. */
export async function assertDraft(userId: string, documentId: string, executor: Pick<Tx, "select"> = db()): Promise<void> {
  const [row] = await executor
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(
      and(
        eq(documents.id, documentId),
        eq(projects.userId, userId),
        isNull(documents.deletedAt),
        isNull(nodes.deletedAt),
        isNull(projects.deletedAt),
      ),
    );
  if (!row) throw notFound("This draft");
}

export async function getDocument(userId: string, documentId: string): Promise<DocumentState> {
  await assertDraft(userId, documentId);
  const [row] = await db().select().from(documents).where(eq(documents.id, documentId));
  return {
    documentId,
    nodeId: row.nodeId,
    state: toBase64(row.state),
    revision: row.revision,
    wordCount: countWords(row.plainText),
    savedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Locks the book, then the draft: the same order as tree changes, so the two cannot deadlock.
 * Deleted drafts, chapters and books are allowed, because a window that still has one open must be able to save it.
 */
export async function lockDocument(tx: Tx, userId: string, documentId: string) {
  const [owned] = await tx
    .select({
      projectId: projects.id,
      projectWordCount: projects.wordCount,
      nodeDeletedAt: nodes.deletedAt,
      projectDeletedAt: projects.deletedAt,
    })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(and(eq(documents.id, documentId), eq(projects.userId, userId)))
    .for("update", { of: projects });
  if (!owned) throw notFound("This draft");
  const [row] = await tx.select().from(documents).where(eq(documents.id, documentId)).for("update");
  return { ...row, ...owned };
}

export async function syncDocument(
  userId: string,
  documentId: string,
  input: { update: Uint8Array; stateVector: Uint8Array; day: string },
): Promise<Saved & { update: Uint8Array } & Pick<SyncResponse, "resend" | "today" | "deleted">> {
  return db().transaction(async (tx) => {
    const current = await lockDocument(tx, userId, documentId);
    const state = mergeUpdates(current.state, input.update);
    let saved: Saved = {
      revision: current.revision,
      wordCount: countWords(current.plainText),
      projectWordCount: current.projectWordCount,
      savedAt: current.updatedAt.toISOString(),
    };
    if (state !== current.state) {
      // Words another device saved, which this one removes without having seen them. They are still in the stored text.
      if (removesText(current.state, input.update, input.stateVector)) {
        await snapshot(tx, { documentId, kind: "named", name: LATE_NAME });
      }
      saved = await writeState(tx, { userId, documentId, state, day: input.day });
      const words = hiddenText(current.state, input.update).text;
      if (words.length > 0) await keepLateWords(tx, { documentId, words, after: state, update: input.update });
    }
    return {
      ...saved,
      today: await wordsOn(tx, { userId, projectId: current.projectId, day: acceptDay(input.day) }),
      update: diffFor(state, input.stateVector),
      ...((current.deletedAt || current.nodeDeletedAt || current.projectDeletedAt) && { deleted: true as const }),
      ...(needsResend(state, input.stateVector) && { resend: true as const }),
    };
  });
}

/** The only place that writes a draft's text. Only the primary draft counts for its chapter and the book. */
export async function writeState(
  tx: Tx,
  args: { userId: string; documentId: string; state: Uint8Array; day: string },
): Promise<Saved> {
  const { userId, documentId } = args;
  const current = await lockDocument(tx, userId, documentId);
  const { projectId, nodeId } = current;
  // Merged again in case the caller read the text before taking the lock: its state must never replace newer words.
  const state = mergeUpdates(current.state, args.state);
  const plainText = toPlainText(state);
  const wordCount = countWords(plainText);
  const now = new Date();

  await keepAutoVersion(tx, current, { state, plainText }, now);

  const revision = current.revision + 1;
  await tx
    .update(documents)
    .set({ state, plainText, wordCount, revision, updatedAt: now })
    .where(eq(documents.id, documentId));
  let { projectWordCount } = current;
  if (current.isPrimary) {
    projectWordCount = await storeNodeWords(tx, { projectId, nodeId, wordCount }, now);
  } else {
    await tx.update(nodes).set({ updatedAt: now }).where(eq(nodes.id, nodeId));
    await tx.update(projects).set({ updatedAt: now }).where(eq(projects.id, projectId));
  }

  const change = wordCount - countWords(current.plainText);
  if (change !== 0) {
    const wordsAdded = Math.max(change, 0);
    const wordsRemoved = Math.max(-change, 0);
    await tx
      .insert(writingDays)
      .values({ userId, projectId, day: acceptDay(args.day, now), wordsAdded, wordsRemoved })
      .onConflictDoUpdate({
        target: [writingDays.userId, writingDays.day, writingDays.projectId],
        set: {
          wordsAdded: sql`${writingDays.wordsAdded} + ${wordsAdded}`,
          wordsRemoved: sql`${writingDays.wordsRemoved} + ${wordsRemoved}`,
        },
      });
  }
  return { revision, wordCount, projectWordCount, savedAt: now.toISOString() };
}

/** Stores the words of a chapter's primary draft and the book's new total, which it returns. The caller holds the book's lock. */
export async function storeNodeWords(
  tx: Tx,
  { projectId, nodeId, wordCount }: { projectId: string; nodeId: string; wordCount: number },
  now: Date,
): Promise<number> {
  await tx.update(nodes).set({ wordCount, updatedAt: now }).where(eq(nodes.id, nodeId));
  const [{ total }] = await tx
    .select({ total: sql<number>`coalesce(sum(${nodes.wordCount}), 0)::int` })
    .from(nodes)
    .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt)));
  await tx.update(projects).set({ wordCount: total, updatedAt: now }).where(eq(projects.id, projectId));
  return total;
}

/** Words written on one day, counted like the writing stats: only ever added, so removing text takes nothing away. */
async function wordsOn(
  tx: Tx,
  { userId, projectId, day }: { userId: string; projectId: string; day: string },
): Promise<SyncResponse["today"]> {
  const [today] = await tx
    .select({
      project: sql<number>`coalesce(sum(${writingDays.wordsAdded}) filter (where ${writingDays.projectId} = ${projectId}), 0)::int`,
      all: sql<number>`coalesce(sum(${writingDays.wordsAdded}), 0)::int`,
    })
    .from(writingDays)
    .where(and(eq(writingDays.userId, userId), eq(writingDays.day, day)));
  return today;
}

/** Runs before the new text is stored, so `snapshot` copies the text that is about to be overwritten. */
async function keepAutoVersion(
  tx: Tx,
  { id: documentId, state, plainText }: typeof documents.$inferSelect,
  next: { state: Uint8Array; plainText: string },
  now: Date,
) {
  const [newest] = await tx
    .select({ createdAt: documentVersions.createdAt, state: documentVersions.state })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.documentId, documentId),
        // Versions dated ahead, after a clock change, would otherwise stay the newest until the clock catches up.
        lte(documentVersions.createdAt, new Date(now.getTime() + 60_000)),
      ),
    )
    .orderBy(desc(documentVersions.createdAt))
    .limit(1);
  // True right after a "before restore" or "before replace" version: the text is already kept.
  if (newest && Buffer.compare(newest.state, state) === 0) return;
  // A comment on its own takes nothing away, so there is nothing to keep.
  if (plainText === next.plainText && sameText(state, next.state)) return;
  const compared = newest && { createdAt: newest.createdAt, text: () => toPlainText(newest.state) };
  if (!needsAutoVersion({ previous: plainText, next: next.plainText, newest: compared ?? null, now })) return;

  await snapshot(tx, { documentId, kind: "auto" });
  const auto = await tx
    .select({ id: documentVersions.id, createdAt: documentVersions.createdAt })
    .from(documentVersions)
    .where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.kind, "auto")));
  const old = autoVersionsToPrune(auto, now).slice(0, PRUNE_LIMIT);
  if (old.length > 0) await tx.delete(documentVersions).where(inArray(documentVersions.id, old));
}

/** The primary draft's text of every live chapter, scene and page in a book, by node id. */
export async function readStates(userId: string, projectId: string): Promise<Map<string, Uint8Array>> {
  const rows = await db()
    .select({ nodeId: documents.nodeId, state: documents.state })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.userId, userId),
        isNull(nodes.deletedAt),
        eq(documents.isPrimary, true),
      ),
    );
  return new Map(rows.map((row) => [row.nodeId, row.state]));
}
