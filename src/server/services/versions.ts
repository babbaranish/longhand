import "server-only";
import { and, desc, eq, or } from "drizzle-orm";
import type { VersionInfo, VersionKind } from "@/lib/types";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, nodes, projects } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { placeLateWords } from "@/server/manuscript/late";
import { replaceContent, toPlainText } from "@/server/manuscript/yjs";
import { lockDocument, writeState } from "./documents";
import { assertNode } from "./nodes";

const info = {
  id: documentVersions.id,
  nodeId: documentVersions.nodeId,
  kind: documentVersions.kind,
  name: documentVersions.name,
  wordCount: documentVersions.wordCount,
  createdAt: documentVersions.createdAt,
};
const toInfo = ({ createdAt, ...row }: Omit<VersionInfo, "createdAt"> & { createdAt: Date }): VersionInfo => ({
  ...row,
  createdAt: createdAt.toISOString(),
});

export async function listVersions(userId: string, nodeId: string): Promise<VersionInfo[]> {
  await assertNode(userId, nodeId);
  const rows = await db()
    .select(info)
    .from(documentVersions)
    .where(eq(documentVersions.nodeId, nodeId))
    .orderBy(desc(documentVersions.createdAt));
  return rows.map(toInfo);
}

export async function createVersion(userId: string, nodeId: string, name: string): Promise<VersionInfo> {
  return db().transaction(async (tx) => {
    await assertNode(userId, nodeId, tx);
    const { state, plainText } = await lockDocument(tx, userId, nodeId);
    const [row] = await tx
      .insert(documentVersions)
      .values({ nodeId, kind: "named", name, state, wordCount: countWords(plainText) })
      .returning(info);
    return toInfo(row);
  });
}

async function loadVersion(executor: Pick<Tx, "select">, userId: string, versionId: string) {
  const [row] = await executor
    .select({ ...info, state: documentVersions.state, projectId: nodes.projectId })
    .from(documentVersions)
    .innerJoin(nodes, eq(nodes.id, documentVersions.nodeId))
    .innerJoin(projects, eq(projects.id, nodes.projectId))
    .where(and(eq(documentVersions.id, versionId), eq(projects.userId, userId)));
  if (!row) throw notFound("This version");
  const { state, projectId, ...rest } = row;
  return { state, projectId, info: toInfo(rest) };
}

export async function getVersionText(userId: string, versionId: string): Promise<{ info: VersionInfo; text: string }> {
  const version = await loadVersion(db(), userId, versionId);
  return { info: version.info, text: toPlainText(version.state) };
}

export async function restoreVersion(userId: string, versionId: string, day: string): Promise<void> {
  await db().transaction(async (tx) => {
    const version = await loadVersion(tx, userId, versionId);
    const { nodeId } = version.info;
    const current = await lockDocument(tx, userId, nodeId);
    await snapshot(tx, { nodeId, kind: "before_restore" });
    const state = replaceContent(current.state, version.state);
    await writeState(tx, { userId, nodeId, projectId: version.projectId, state, day });
  });
}

/** A named version, so that it is never pruned and says in the list what it is. */
export const LATE_NAME = "Late changes from another device";
const DAY = 24 * 60 * 60 * 1000;

/** Keeps words that arrived after their paragraph was removed. Looks at a few versions only, to bound the cost. */
export async function keepLateWords(
  tx: Tx,
  args: { nodeId: string; words: string[]; after: Uint8Array; update: Uint8Array },
): Promise<void> {
  const { nodeId } = args;
  const rows = await tx
    .select({ id: documentVersions.id, name: documentVersions.name, state: documentVersions.state, createdAt: documentVersions.createdAt })
    .from(documentVersions)
    .where(
      and(
        eq(documentVersions.nodeId, nodeId),
        or(
          eq(documentVersions.kind, "before_restore"),
          and(eq(documentVersions.kind, "named"), eq(documentVersions.name, LATE_NAME)),
        ),
      ),
    )
    .orderBy(desc(documentVersions.createdAt))
    .limit(5);
  const { id, state } = placeLateWords({
    ...args,
    versions: rows.map((row) => ({
      id: row.id,
      state: row.state,
      reusable: row.name === LATE_NAME && Date.now() - row.createdAt.getTime() < DAY,
    })),
  });
  const wordCount = countWords(toPlainText(state));
  if (id) await tx.update(documentVersions).set({ state, wordCount }).where(eq(documentVersions.id, id));
  else await tx.insert(documentVersions).values({ nodeId, kind: "named", name: LATE_NAME, state, wordCount });
}

/** Keeps a copy of a chapter's text as it is stored now. The caller has checked ownership. */
export async function snapshot(
  tx: Tx,
  args: { nodeId: string; kind: VersionKind; name?: string | null },
): Promise<void> {
  const [row] = await tx.select().from(documents).where(eq(documents.nodeId, args.nodeId));
  if (!row) return;
  await tx.insert(documentVersions).values({
    nodeId: args.nodeId,
    kind: args.kind,
    name: args.name ?? null,
    state: row.state,
    wordCount: countWords(row.plainText),
  });
}
