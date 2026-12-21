import { and, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Project } from "@/lib/types";
import type { projectCreate, projectUpdate } from "@/lib/validation";
import { db, type Db, type Tx } from "../db";
import { assets, documents, nodes, projects } from "../db/schema";
import { AppError, notFound } from "../errors";
import { countDrafts } from "./documents";
import { firstDraft } from "./drafts";
import { ensureBookGoal } from "./goals";
import { refuseUnseen } from "./unseen";

export const PROJECT_VIEWS = ["active", "archived", "deleted", "all"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

type ProjectRow = typeof projects.$inferSelect;

const iso = (date: Date | null) => date?.toISOString() ?? null;

function toProject(row: ProjectRow, chapterCount: number): Project {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    synopsis: row.synopsis,
    type: row.type,
    genre: row.genre,
    status: row.status,
    cloth: row.cloth,
    targetWords: row.targetWords,
    wordCount: row.wordCount,
    coverAssetId: row.coverAssetId,
    frontMatter: row.frontMatter,
    chapterCount,
    lastOpenedAt: iso(row.lastOpenedAt),
    archivedAt: iso(row.archivedAt),
    deletedAt: iso(row.deletedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Adds the live chapters of each book. The rows are already known to be the writer's own. */
async function toProjects(executor: Db | Tx, rows: ProjectRow[]): Promise<Project[]> {
  if (rows.length === 0) return [];
  const counts = await executor
    .select({ projectId: nodes.projectId, chapters: sql<number>`count(*)::int` })
    .from(nodes)
    .where(and(inArray(nodes.projectId, rows.map((row) => row.id)), eq(nodes.kind, "chapter"), isNull(nodes.deletedAt)))
    .groupBy(nodes.projectId);
  const chapters = new Map(counts.map((count) => [count.projectId, count.chapters]));
  return rows.map((row) => toProject(row, chapters.get(row.id) ?? 0));
}

/** A cover must be one of the writer's own images. */
async function assertCover(executor: Db | Tx, userId: string, coverAssetId: string | null | undefined) {
  if (!coverAssetId) return;
  const [asset] = await executor
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.id, coverAssetId), eq(assets.userId, userId)))
    .limit(1);
  if (!asset) throw new AppError("invalid", "That cover image could not be used.");
}

/** Every book of the view, without a limit: a book that is left out would look lost. */
export async function listProjects(userId: string, { view }: { view: ProjectView }): Promise<Project[]> {
  const states: Record<ProjectView, SQL | undefined> = {
    all: undefined,
    active: and(isNull(projects.deletedAt), isNull(projects.archivedAt)),
    archived: and(isNull(projects.deletedAt), isNotNull(projects.archivedAt)),
    deleted: isNotNull(projects.deletedAt),
  };
  const rows = await db()
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), states[view]))
    .orderBy(sql`${projects.lastOpenedAt} desc nulls last`, desc(projects.createdAt));
  return toProjects(db(), rows);
}

/** Deleted books are hidden here. Restoring one goes through updateProject. */
export async function getProject(userId: string, projectId: string): Promise<Project> {
  const [row] = await db()
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .limit(1);
  if (!row) throw notFound("This book");
  return (await toProjects(db(), [row]))[0];
}

export async function createProject(userId: string, input: z.output<typeof projectCreate>): Promise<Project> {
  return db().transaction(async (tx) => {
    await assertCover(tx, userId, input.coverAssetId);
    const [row] = await tx.insert(projects).values({ ...input, userId }).returning();
    const [chapter] = await tx
      .insert(nodes)
      .values({ projectId: row.id, section: "body", kind: "chapter", title: "Chapter 1", position: 0 })
      .returning({ id: nodes.id });
    await firstDraft(tx, chapter.id);
    if (row.targetWords !== null) await ensureBookGoal(tx, userId, row.id);
    return toProject(row, 1);
  });
}

export async function updateProject(
  userId: string,
  projectId: string,
  input: z.output<typeof projectUpdate>,
  offset?: number,
): Promise<Project> {
  const { archived, deleted, frontMatter, was, ...fields } = input;
  const now = new Date();
  // Putting a book away or bringing it back is not an edit, so "last edited" stays.
  const onlyMoved = (archived ?? deleted) !== undefined && !frontMatter && Object.keys(fields).length === 0;
  const set: Omit<Partial<typeof projects.$inferInsert>, "frontMatter" | "updatedAt"> & { frontMatter?: SQL; updatedAt?: SQL } = {
    ...fields,
    // Always later than before: of two saves at once, the one that had to wait holds both changes and must look newest.
    updatedAt: onlyMoved ? undefined : sql`greatest(${now.toISOString()}::timestamptz, ${projects.updatedAt} + interval '1 millisecond')`,
  };
  if (archived !== undefined) set.archivedAt = archived ? now : null;
  if (deleted !== undefined) set.deletedAt = deleted ? now : null;
  // Merged key by key in the database, so two devices editing different fields do not overwrite each other.
  if (frontMatter !== undefined) set.frontMatter = sql`${projects.frontMatter} || ${JSON.stringify(frontMatter)}::jsonb`;
  return db().transaction(async (tx) => {
    await assertCover(tx, userId, fields.coverAssetId);
    const mine = and(eq(projects.id, projectId), eq(projects.userId, userId));
    if (was || deleted !== undefined) {
      const [stored] = await tx.select().from(projects).where(mine).for("update");
      if (!stored) throw notFound("This book");
      const { frontMatter: pages, ...texts } = was ?? {};
      refuseUnseen(stored, fields, texts);
      refuseUnseen(stored.frontMatter, frontMatter ?? {}, pages);
      if (deleted !== undefined && deleted !== (stored.deletedAt !== null)) {
        const live = and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt), isNull(documents.deletedAt));
        await countDrafts(tx, { userId, projectId, offset }, live, deleted);
      }
    }
    // No deleted filter here on purpose: a deleted book must be findable to restore it.
    const [row] = await tx
      .update(projects)
      .set(set)
      .where(mine)
      .returning();
    if (!row) throw notFound("This book");
    if (typeof fields.targetWords === "number") await ensureBookGoal(tx, userId, projectId);
    return (await toProjects(tx, [row]))[0];
  });
}

export async function touchProject(userId: string, projectId: string): Promise<void> {
  const [row] = await db()
    .update(projects)
    .set({ lastOpenedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .returning({ id: projects.id });
  if (!row) throw notFound("This book");
}
