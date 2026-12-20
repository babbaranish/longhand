import "server-only";
import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { toBase64 } from "@/lib/base64";
import type { DocumentState, SyncResponse } from "@/lib/types";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, nodes, projects, writingDays } from "@/server/db/schema";
import { AppError, notFound } from "@/server/errors";
import { acceptDay, autoVersionsToPrune, needsAutoVersion } from "@/server/manuscript/policy";
import { diffFor, emptyState, hiddenText, mergeUpdates, needsResend, removesText, sameText, toPlainText } from "@/server/manuscript/yjs";
import { assertNode } from "./nodes";
import { keepLateWords, LATE_NAME, snapshot } from "./versions";

/** Old versions removed in one save at most, so that a save never has to wait for a long clean-up. */
const PRUNE_LIMIT = 200;

interface Saved {
  revision: number;
  wordCount: number;
  projectWordCount: number;
}

const noText = () => new AppError("invalid", "Parts hold chapters, not text. Open a chapter to write.");

export async function getDocument(userId: string, nodeId: string): Promise<DocumentState> {
  const node = await assertNode(userId, nodeId);
  if (node.kind === "part") throw noText();
  const [row] = await db().select().from(documents).where(eq(documents.nodeId, nodeId));
  return {
    nodeId,
    state: toBase64(row?.state ?? emptyState()),
    revision: row?.revision ?? 0,
    wordCount: countWords(row?.plainText ?? ""),
  };
}

/**
 * Locks the book, then the chapter's text: the same order as tree changes, so the two cannot deadlock.
 * Deleted chapters are allowed, because a window that still has one open must be able to save it.
 */
export async function lockDocument(tx: Tx, userId: string, nodeId: string) {
  const [owned] = await tx
    .select({ projectId: projects.id, kind: nodes.kind, projectWordCount: projects.wordCount })
    .from(nodes)
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(and(eq(nodes.id, nodeId), eq(projects.userId, userId)))
    .for("update", { of: projects });
  if (!owned) throw notFound("This chapter");
  if (owned.kind === "part") throw noText();
  await tx.insert(documents).values({ nodeId, state: emptyState() }).onConflictDoNothing();
  const [row] = await tx.select().from(documents).where(eq(documents.nodeId, nodeId)).for("update");
  return { ...row, projectId: owned.projectId, projectWordCount: owned.projectWordCount };
}

export async function syncDocument(
  userId: string,
  nodeId: string,
  input: { update: Uint8Array; stateVector: Uint8Array; day: string },
): Promise<Saved & { update: Uint8Array } & Pick<SyncResponse, "resend">> {
  return db().transaction(async (tx) => {
    const current = await lockDocument(tx, userId, nodeId);
    const state = mergeUpdates(current.state, input.update);
    let saved: Saved = {
      revision: current.revision,
      wordCount: countWords(current.plainText),
      projectWordCount: current.projectWordCount,
    };
    if (state !== current.state) {
      // Words another device saved, which this one removes without having seen them. They are still in the stored text.
      if (removesText(current.state, input.update, input.stateVector)) {
        await snapshot(tx, { nodeId, kind: "named", name: LATE_NAME });
      }
      saved = await writeState(tx, { userId, nodeId, projectId: current.projectId, state, day: input.day });
      const words = hiddenText(current.state, input.update).text;
      if (words.length > 0) await keepLateWords(tx, { nodeId, words, after: state, update: input.update });
    }
    return {
      ...saved,
      update: diffFor(state, input.stateVector),
      ...(needsResend(state, input.stateVector) && { resend: true as const }),
    };
  });
}

/** The only place that writes a chapter's text. */
export async function writeState(
  tx: Tx,
  args: { userId: string; nodeId: string; projectId: string; state: Uint8Array; day: string },
): Promise<Saved> {
  const { userId, nodeId } = args;
  const current = await lockDocument(tx, userId, nodeId);
  const { projectId } = current;
  // Merged again in case the caller read the text before taking the lock: its state must never replace newer words.
  const state = mergeUpdates(current.state, args.state);
  const plainText = toPlainText(state);
  const wordCount = countWords(plainText);
  const now = new Date();

  await keepAutoVersion(tx, current, { state, plainText }, now);

  const revision = current.revision + 1;
  await tx.update(documents).set({ state, plainText, revision, updatedAt: now }).where(eq(documents.nodeId, nodeId));
  await tx.update(nodes).set({ wordCount, updatedAt: now }).where(eq(nodes.id, nodeId));
  const [{ total }] = await tx
    .select({ total: sql<number>`coalesce(sum(${nodes.wordCount}), 0)::int` })
    .from(nodes)
    .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt)));
  await tx.update(projects).set({ wordCount: total, updatedAt: now }).where(eq(projects.id, projectId));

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
  return { revision, wordCount, projectWordCount: total };
}

/** Runs before the new text is stored, so `snapshot` copies the text that is about to be overwritten. */
async function keepAutoVersion(
  tx: Tx,
  { nodeId, state, plainText }: typeof documents.$inferSelect,
  next: { state: Uint8Array; plainText: string },
  now: Date,
) {
  const [newest] = await tx
    .select({ createdAt: documentVersions.createdAt, state: documentVersions.state })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.nodeId, nodeId),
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

  await snapshot(tx, { nodeId, kind: "auto" });
  const auto = await tx
    .select({ id: documentVersions.id, createdAt: documentVersions.createdAt })
    .from(documentVersions)
    .where(and(eq(documentVersions.nodeId, nodeId), eq(documentVersions.kind, "auto")));
  const old = autoVersionsToPrune(auto, now).slice(0, PRUNE_LIMIT);
  if (old.length > 0) await tx.delete(documentVersions).where(inArray(documentVersions.id, old));
}

/** The text of every live chapter and scene in a book that has any. */
export async function readStates(userId: string, projectId: string): Promise<Map<string, Uint8Array>> {
  const rows = await db()
    .select({ nodeId: documents.nodeId, state: documents.state })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(nodes.deletedAt)));
  return new Map(rows.map((row) => [row.nodeId, row.state]));
}
