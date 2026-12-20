import "server-only";
import { and, asc, eq, getTableColumns, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { isPast, isRecurring, PAST_DUE } from "@/lib/goals";
import type { Goal } from "@/lib/types";
import type { goalCreate, goalUpdate } from "@/lib/validation";
import { db, type Tx } from "../db";
import { goals, nodes, projects, user } from "../db/schema";
import { AppError, notFound } from "../errors";
import { acceptDay } from "../manuscript/policy";

const MAX_GOALS = 200;

/** A goal with the target of its book, which is where a book goal keeps its number. */
type GoalRow = typeof goals.$inferSelect & { bookTarget: number | null };

const goalColumns = { ...getTableColumns(goals), bookTarget: projects.targetWords };
/** Goals of deleted books and chapters are hidden with them. A goal without a book or chapter passes. */
const inSight = and(isNull(projects.deletedAt), isNull(nodes.deletedAt));

function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    projectId: row.projectId,
    nodeId: row.nodeId,
    kind: row.kind,
    title: row.title,
    targetWords: row.kind === "book" ? row.bookTarget : row.targetWords,
    dueOn: row.dueOn,
    pausedAt: row.pausedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const invalid = (message: string) => new AppError("invalid", message);

function assertFits(goal: Pick<Goal, "kind" | "projectId" | "title" | "targetWords" | "dueOn">) {
  if (isRecurring(goal) && !goal.targetWords) throw invalid("Enter how many words to write.");
  if (isRecurring(goal) && goal.dueOn) throw invalid("This kind of goal starts again by itself, so it has no due date.");
  if (goal.kind === "milestone" && !goal.title) throw invalid("Give the milestone a name.");
  if (goal.kind === "milestone" && goal.targetWords && !goal.projectId) {
    throw invalid("Choose a book for a milestone with a number of words.");
  }
}

/** `today` is the writer's local date. Without it, only a day that is over everywhere on Earth is refused. */
function assertNotPast(dueOn: string | null, had: string | null, today?: string) {
  const day = today ? acceptDay(today) : new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 10);
  if (isPast(dueOn, had, day)) throw invalid(PAST_DUE);
}

/** Locks the book, so its target and its goal change together. Transactions lock the writer, then the book, then the goal. */
async function lockBook(tx: Tx, userId: string, projectId: string) {
  const [row] = await tx
    .select({ targetWords: projects.targetWords })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .for("update");
  if (!row) throw notFound("This book");
  return row;
}

async function setBookTarget(tx: Tx, userId: string, projectId: string, targetWords: number | null) {
  await tx
    .update(projects)
    .set({ targetWords, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
}

async function assertNoBookGoal(tx: Tx, projectId: string) {
  const [other] = await tx
    .select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.projectId, projectId), eq(goals.kind, "book"), isNull(goals.deletedAt)));
  if (other) throw new AppError("conflict", "This book already has a goal. Edit that one instead.");
}

/** Locks the writer's row, so two requests cannot both take the last place. Saving text is not held up by this lock. */
async function assertRoom(tx: Tx, userId: string) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("no key update");
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(goals)
    .leftJoin(projects, eq(projects.id, goals.projectId))
    .leftJoin(nodes, eq(nodes.id, goals.nodeId))
    .where(and(eq(goals.userId, userId), isNull(goals.deletedAt), inSight));
  if (count >= MAX_GOALS) throw invalid(`You have ${MAX_GOALS} goals. Delete one to add another.`);
}

/** Deleted goals are returned too, because a deleted goal can be brought back. */
async function loadGoal(tx: Tx, userId: string, goalId: string, lock = false): Promise<GoalRow> {
  const query = tx
    .select(goalColumns)
    .from(goals)
    .leftJoin(projects, eq(projects.id, goals.projectId))
    .leftJoin(nodes, eq(nodes.id, goals.nodeId))
    .where(and(eq(goals.id, goalId), eq(goals.userId, userId), inSight));
  const [row] = await (lock ? query.for("update", { of: goals }) : query);
  if (!row) throw notFound("This goal");
  return row;
}

/** Gives a book its goal when it has none. The number of words itself stays on the book. */
export async function ensureBookGoal(tx: Tx, userId: string, projectId: string): Promise<void> {
  // A goal that was deleted is outside the unique index, so a new target after that gets a new goal.
  await tx.insert(goals).values({ userId, projectId, kind: "book" }).onConflictDoNothing();
}

/** With a book: its goals and the ones for every book. Without: all of them. */
export async function listGoals(userId: string, projectId: string | null): Promise<Goal[]> {
  const rows = await db()
    .select(goalColumns)
    .from(goals)
    .leftJoin(projects, eq(projects.id, goals.projectId))
    .leftJoin(nodes, eq(nodes.id, goals.nodeId))
    .where(
      and(
        eq(goals.userId, userId),
        isNull(goals.deletedAt),
        inSight,
        projectId ? or(eq(goals.projectId, projectId), isNull(goals.projectId)) : undefined,
      ),
    )
    .orderBy(asc(goals.createdAt), asc(goals.id));
  return rows.map(toGoal);
}

export async function createGoal(userId: string, input: z.output<typeof goalCreate>, today?: string): Promise<Goal> {
  const { kind, title = "", targetWords = null, dueOn = null, nodeId = null } = input;
  assertNotPast(dueOn, null, today);
  return db().transaction(async (tx) => {
    await assertRoom(tx, userId);

    let projectId = input.projectId ?? null;
    if (nodeId) {
      const [node] = await tx
        .select({ projectId: nodes.projectId, kind: nodes.kind })
        .from(nodes)
        .innerJoin(projects, eq(projects.id, nodes.projectId))
        .where(and(eq(nodes.id, nodeId), eq(projects.userId, userId), inSight));
      if (!node) throw notFound("This chapter");
      if (node.kind !== "chapter" && node.kind !== "scene") throw invalid("Choose a chapter or a scene.");
      if (projectId && projectId !== node.projectId) throw invalid("That chapter is in another book.");
      projectId = node.projectId;
    }
    assertFits({ kind, projectId, title, targetWords, dueOn });

    let bookTarget: number | null = null;
    if (projectId) {
      bookTarget = (await lockBook(tx, userId, projectId)).targetWords;
      if (kind === "book") {
        await assertNoBookGoal(tx, projectId);
        if (input.targetWords !== undefined) await setBookTarget(tx, userId, projectId, (bookTarget = targetWords));
      }
    }
    const [row] = await tx
      .insert(goals)
      .values({ userId, projectId, nodeId, kind, title, targetWords: kind === "book" ? null : targetWords, dueOn })
      .returning();
    return toGoal({ ...row, bookTarget });
  });
}

/**
 * Edits, pauses, completes, deletes or brings back a goal. Completing ends a pause, so a reopened goal is active.
 * Deleting a book goal clears the book's target: bringing it back needs targetWords again.
 */
export async function updateGoal(
  userId: string, goalId: string, input: z.output<typeof goalUpdate>, today?: string,
): Promise<Goal> {
  const { paused, completed, deleted } = input;
  return db().transaction(async (tx) => {
    const found = await loadGoal(tx, userId, goalId);
    const bookId = found.kind === "book" ? found.projectId : null;
    if (found.deletedAt && deleted === false) await assertRoom(tx, userId);
    if (bookId) await lockBook(tx, userId, bookId);

    const goal = await loadGoal(tx, userId, goalId, true);
    if (goal.deletedAt) {
      // Sent twice. The book may have a new target by now, so nothing is cleared again.
      if (deleted) return toGoal(goal);
      if (deleted === undefined) throw notFound("This goal");
      if (bookId) await assertNoBookGoal(tx, bookId);
    }

    const { title = goal.title, dueOn = goal.dueOn } = input;
    const targetWords = input.targetWords === undefined ? toGoal(goal).targetWords : input.targetWords;
    if (!deleted) assertFits({ kind: goal.kind, projectId: goal.projectId, title, targetWords, dueOn });

    assertNotPast(dueOn, goal.dueOn, today);

    const now = new Date();
    const at = (wanted: boolean | undefined, current: Date | null) =>
      wanted === undefined ? current : wanted ? (current ?? now) : null;
    const completedAt = at(completed, goal.completedAt);
    const bookTarget = deleted ? null : targetWords;
    if (bookId && bookTarget !== goal.bookTarget) await setBookTarget(tx, userId, bookId, bookTarget);
    const [row] = await tx
      .update(goals)
      .set({
        title,
        dueOn,
        targetWords: bookId ? null : targetWords,
        completedAt,
        pausedAt: completedAt ? null : at(paused, goal.pausedAt),
        deletedAt: at(deleted, goal.deletedAt),
        updatedAt: now,
      })
      .where(and(eq(goals.id, goalId), eq(goals.userId, userId)))
      .returning();
    return toGoal({ ...row, bookTarget });
  });
}
