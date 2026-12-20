import { and, desc, eq, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Project } from "@/lib/types";
import type { projectCreate, projectUpdate } from "@/lib/validation";
import { db, type Db, type Tx } from "../db";
import { assets, nodes, projects } from "../db/schema";
import { AppError, notFound } from "../errors";

export const PROJECT_VIEWS = ["active", "archived", "deleted"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

type ProjectRow = typeof projects.$inferSelect;

const iso = (date: Date | null) => date?.toISOString() ?? null;

function toProject(row: ProjectRow): Project {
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
    lastOpenedAt: iso(row.lastOpenedAt),
    archivedAt: iso(row.archivedAt),
    deletedAt: iso(row.deletedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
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

export async function listProjects(userId: string, { view }: { view: ProjectView }): Promise<Project[]> {
  const state =
    view === "deleted"
      ? isNotNull(projects.deletedAt)
      : and(isNull(projects.deletedAt), view === "archived" ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt));
  const rows = await db()
    .select()
    .from(projects)
    .where(and(eq(projects.userId, userId), state))
    .orderBy(sql`${projects.lastOpenedAt} desc nulls last`, desc(projects.createdAt))
    .limit(500);
  return rows.map(toProject);
}

/** Deleted books are hidden here. Restoring one goes through updateProject. */
export async function getProject(userId: string, projectId: string): Promise<Project> {
  const [row] = await db()
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .limit(1);
  if (!row) throw notFound("This book");
  return toProject(row);
}

export async function createProject(userId: string, input: z.output<typeof projectCreate>): Promise<Project> {
  return db().transaction(async (tx) => {
    await assertCover(tx, userId, input.coverAssetId);
    const [row] = await tx.insert(projects).values({ ...input, userId }).returning();
    await tx.insert(nodes).values({ projectId: row.id, section: "body", kind: "chapter", title: "Chapter 1", position: 0 });
    return toProject(row);
  });
}

export async function updateProject(
  userId: string,
  projectId: string,
  input: z.output<typeof projectUpdate>,
): Promise<Project> {
  const { archived, deleted, frontMatter, ...fields } = input;
  await assertCover(db(), userId, fields.coverAssetId);
  const now = new Date();
  const set: Omit<Partial<typeof projects.$inferInsert>, "frontMatter"> & { frontMatter?: SQL } = {
    ...fields,
    updatedAt: now,
  };
  if (archived !== undefined) set.archivedAt = archived ? now : null;
  if (deleted !== undefined) set.deletedAt = deleted ? now : null;
  // Merged key by key in the database, so two devices editing different fields do not overwrite each other.
  if (frontMatter !== undefined) set.frontMatter = sql`${projects.frontMatter} || ${JSON.stringify(frontMatter)}::jsonb`;
  // No deleted filter here on purpose: a deleted book must be findable to restore it.
  const [row] = await db()
    .update(projects)
    .set(set)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning();
  if (!row) throw notFound("This book");
  return toProject(row);
}

export async function touchProject(userId: string, projectId: string): Promise<void> {
  const [row] = await db()
    .update(projects)
    .set({ lastOpenedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .returning({ id: projects.id });
  if (!row) throw notFound("This book");
}
