import "server-only";
import { and, desc, eq, gt, inArray, isNull, lte, type SQL, sql } from "drizzle-orm";
import { toBase64 } from "@/lib/base64";
import type { DocumentState, SyncResponse } from "@/lib/types";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, nodes, projects, writingDays } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { acceptDay, autoVersionsToPrune, needsAutoVersion, WORTH_KEEPING, writerDay } from "@/server/manuscript/policy";
import { diffFor, hiddenText, mergeUpdates, needsResend, removesText, sameText, toPlainText } from "@/server/manuscript/yjs";
import { dayWords } from "./stats";
import { keepLateWords, LATE_NAME, snapshot } from "./versions";

/** Old versions removed in one save at most, so that a save never has to wait for a long clean-up. */
const PRUNE_LIMIT = 200;
const DAY = 24 * 60 * 60 * 1000;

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

/**
 * The only place that writes a draft's text. Only the primary draft counts for its chapter and the book. `restored` text
 * was written before, so it only makes up for what was taken off the day.
 */
export async function writeState(
  tx: Tx,
  args: { userId: string; documentId: string; state: Uint8Array; day: string; restored?: boolean },
): Promise<Saved> {
  const { userId, documentId } = args;
  const current = await lockDocument(tx, userId, documentId);
  const { projectId, nodeId } = current;
  // Merged again in case the caller read the text before taking the lock: its state must never replace newer words.
  const state = mergeUpdates(current.state, args.state);
  const plainText = toPlainText(state);
  const wordCount = countWords(plainText);
  const now = new Date();

  const change = wordCount - countWords(current.plainText);
  // Before the text that is overwritten becomes the newest version.
  const back = args.restored ? Math.max(change, 0) : await wordsBack(tx, documentId, current.plainText, plainText, change);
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

  if (change !== 0) {
    const on = { userId, projectId, day: acceptDay(args.day, now) };
    await countDay(tx, on, { added: Math.max(change, 0) - back, removed: Math.max(-change, 0) - back });
  }
  return { revision, wordCount, projectWordCount, savedAt: now.toISOString() };
}

/**
 * Changes what was written on a day. `removed` is below zero for text that comes back. More can be removed than was added,
 * when old text is cut: that debt stands, so that an undo first makes up for it. Writing new words forgives it: 500 words
 * written after cutting 1,000 old ones count as 500. That is also the limit of this: once forgiven, old text that comes
 * back makes up for words that were written and deleted today, as the row does not say which were removed.
 */
async function countDay(
  tx: Tx,
  on: { userId: string; projectId: string; day: string },
  { added, removed }: { added: number; removed: number },
): Promise<void> {
  const { wordsAdded, wordsRemoved } = writingDays;
  // What comes back in the same save goes first, or words deleted today would come back with it.
  const left = sql`greatest(${wordsRemoved} + ${removed}, 0)`;
  await tx
    .insert(writingDays)
    .values({ ...on, wordsAdded: added, wordsRemoved: Math.max(removed, 0) })
    .onConflictDoUpdate({
      target: [writingDays.userId, writingDays.day, writingDays.projectId],
      set: {
        wordsAdded: sql`${wordsAdded} + ${added}`,
        wordsRemoved: added > 0 ? sql`least(${wordsAdded}, ${left})` : left,
      },
    });
}

/**
 * How many of the words a save adds are whole paragraphs, or the rest of them, that the newest version still has: an undone
 * cut, or text that was cut and pasted elsewhere in the draft. They were written before.
 */
async function wordsBack(tx: Tx, documentId: string, previous: string, next: string, change: number): Promise<number> {
  // shortcut: a smaller cut may not be in any version, one from before the newest version is not found, and neither is old
  // text cut from another chapter, when that cut is saved before the paste. Bringing those back counts as writing. Read
  // more versions, and those of other chapters, if that is ever noticed.
  if (change <= WORTH_KEEPING) return 0;
  const [newest] = await tx
    .select({ state: documentVersions.state })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, documentId))
    .orderBy(desc(documentVersions.createdAt))
    .limit(1);
  if (!newest) return 0;
  const [had, before, after] = [toPlainText(newest.state), previous, next].map((text) => new Set(text.split("\n")));
  const came = [...after].filter((line) => had.has(line) && !before.has(line));
  const gone = [...before].filter((line) => !after.has(line));
  return Math.min(change, Math.max(0, countWords(came.join("\n")) - countWords(gone.join("\n"))));
}

/**
 * Takes drafts that are deleted off today's words, or puts them back, as far as they were made today. What was written in
 * older ones stays counted. Text a draft started with as a copy or an import was never counted.
 */
export async function countDrafts(
  tx: Tx,
  { userId, projectId, offset }: { userId: string; projectId: string; offset?: number },
  which: SQL | undefined,
  deleted: boolean,
): Promise<void> {
  const now = new Date();
  const day = writerDay(now, offset);
  const rows = await tx
    .select({
      createdAt: documents.createdAt,
      words: sql<number>`${documents.wordCount} - coalesce((
        select v.word_count from ${documentVersions} v
        where v.document_id = ${documents.id} and v.created_at <= ${documents.createdAt} limit 1), 0)`,
    })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    // Without a save, all of its text is what it started with.
    .where(and(which, gt(documents.revision, 0), gt(documents.createdAt, new Date(now.getTime() - 2 * DAY))));
  const words = rows.reduce((sum, row) => (writerDay(row.createdAt, offset) === day ? sum + row.words : sum), 0);
  if (words !== 0) await countDay(tx, { userId, projectId, day }, { added: 0, removed: deleted ? words : -words });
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

/** Words written on one day, counted like the writing stats. */
async function wordsOn(
  tx: Tx,
  { userId, projectId, day }: { userId: string; projectId: string; day: string },
): Promise<SyncResponse["today"]> {
  const [today] = await tx
    .select({
      project: sql<number>`coalesce(sum(${dayWords}) filter (where ${writingDays.projectId} = ${projectId}), 0)::int`,
      all: sql<number>`coalesce(sum(${dayWords}), 0)::int`,
    })
    .from(writingDays)
    .where(and(eq(writingDays.userId, userId), eq(writingDays.day, day)));
  return today;
}

/** Runs before the new text is stored, so `snapshot` copies the text that is about to be overwritten. */
async function keepAutoVersion(
  tx: Tx,
  { id: documentId, state, plainText, revision, createdAt }: typeof documents.$inferSelect,
  next: { state: Uint8Array; plainText: string },
  now: Date,
) {
  // The first save into a copy or an import. The version has the draft's own date, by which `countDrafts` knows what it
  // started with.
  if (revision === 0 && plainText !== "" && now.getTime() - createdAt.getTime() < DAY) {
    return snapshot(tx, { documentId, kind: "auto", createdAt });
  }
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
