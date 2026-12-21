import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { findMatches, replacementFor } from "@/lib/find";
import { flatten } from "@/lib/tree";
import type { SearchHit, SearchOptions } from "@/lib/types";
import { db, type Tx } from "@/server/db";
import { documents, documentVersions, nodes, projects } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { editText, replaceContent, toJSON, toPlainText } from "@/server/manuscript/yjs";
import { getTree } from "./nodes";
import { getProject } from "./projects";
import { writeState } from "./documents";
import { snapshot } from "./versions";

const MAX_MATCHES = 5_000;
const EXCERPTS = 3;
const CONTEXT = 40;

/** Hits in reading order. Stops counting at MAX_MATCHES so one search cannot scan forever. */
export async function searchProject(userId: string, projectId: string, options: SearchOptions): Promise<SearchHit[]> {
  await getProject(userId, projectId);
  const drafts = new Map(
    (
      await db()
        .select({ nodeId: documents.nodeId, documentId: documents.id, text: documents.plainText })
        .from(documents)
        .innerJoin(nodes, eq(nodes.id, documents.nodeId))
        .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt), eq(documents.isPrimary, true)))
    ).map((row) => [row.nodeId, row]),
  );

  const hits: SearchHit[] = [];
  let total = 0;
  for (const node of flatten(await getTree(userId, projectId))) {
    const draft = drafts.get(node.id);
    if (!draft) continue;
    const { documentId, text } = draft;
    const matches = findMatches(text, options).slice(0, MAX_MATCHES - total);
    if (matches.length === 0) continue;
    total += matches.length;
    hits.push({
      nodeId: node.id,
      documentId,
      nodeTitle: node.title,
      count: matches.length,
      excerpts: matches.slice(0, EXCERPTS).map((match) => excerpt(text, match)),
    });
    if (total >= MAX_MATCHES) break;
  }
  return hits;
}

type Replace = SearchOptions & { replacement: string; nodeIds: string[]; day: string };

/** The primary drafts of the live chapters among `nodeIds`. Locks the book first, like every other change to it. */
async function lockDrafts(tx: Tx, userId: string, projectId: string, nodeIds: string[]) {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .for("update");
  if (!project) throw notFound("The book");

  // Ordered locks: concurrent replaces take the same row order, so they cannot deadlock.
  return tx
    .select({ id: documents.id, nodeId: documents.nodeId, state: documents.state })
    .from(documents)
    .innerJoin(nodes, eq(nodes.id, documents.nodeId))
    .where(
      and(
        inArray(documents.nodeId, nodeIds),
        eq(documents.isPrimary, true),
        eq(nodes.projectId, projectId),
        isNull(nodes.deletedAt),
      ),
    )
    .orderBy(asc(documents.nodeId))
    .for("update", { of: documents });
}

const replaceWords = (state: Uint8Array, input: Replace) =>
  editText(state, (text) =>
    findMatches(text, input).map(({ start, end }) => ({
      start,
      end,
      insert: replacementFor(text.slice(start, end), input.replacement, input.matchCase),
    })),
  );

/** One transaction for the whole book: a "before_replace" version per changed chapter, then the edit. Primary drafts only. */
export async function replaceInProject(
  userId: string,
  projectId: string,
  input: Replace,
): Promise<{ changes: number; nodeIds: string[] }> {
  return db().transaction(async (tx: Tx) => {
    const ids = [...new Set(input.nodeIds.map((id) => id.toLowerCase()))];
    const rows = await lockDrafts(tx, userId, projectId, ids);
    if (rows.length !== ids.length) throw notFound("A chapter");

    let changes = 0;
    const changedIds: string[] = [];
    for (const row of rows) {
      if (findMatches(toPlainText(row.state), input).length === 0) continue;
      const edited = replaceWords(row.state, input);
      // A match that only exists across a line break or image is not editable, so nothing changes.
      if (edited.changes === 0) continue;
      await snapshot(tx, { documentId: row.id, kind: "before_replace", name: null });
      await writeState(tx, { userId, documentId: row.id, state: edited.state, day: input.day });
      changes += edited.changes;
      changedIds.push(row.nodeId);
    }
    return { changes, nodeIds: changedIds };
  });
}

/**
 * Puts back the text from before a replace, in one transaction. `input` is what was replaced, in the chapters it changed.
 * A chapter is left out when its text is not exactly what that replace made of it: it was changed since then, and going
 * back would lose that. Returns the chapters that were put back.
 */
export async function undoReplaceInProject(userId: string, projectId: string, input: Replace): Promise<{ nodeIds: string[] }> {
  return db().transaction(async (tx: Tx) => {
    const undone: string[] = [];
    for (const row of await lockDrafts(tx, userId, projectId, input.nodeIds)) {
      const [version] = await tx
        .select({ state: documentVersions.state })
        .from(documentVersions)
        .where(and(eq(documentVersions.documentId, row.id), eq(documentVersions.kind, "before_replace")))
        .orderBy(desc(documentVersions.createdAt))
        .limit(1);
      if (!version) continue;
      // Already put back: the answer to an earlier try got lost on its way.
      if (sameContent(version.state, row.state)) {
        undone.push(row.nodeId);
        continue;
      }
      const replaced = replaceWords(version.state, input);
      if (replaced.changes === 0 || !sameContent(replaced.state, row.state)) continue;
      // As when a version is restored: words from a device that was offline find their paragraph in it.
      await snapshot(tx, { documentId: row.id, kind: "before_restore" });
      const state = replaceContent(row.state, version.state);
      await writeState(tx, { userId, documentId: row.id, state, day: input.day, restored: true });
      undone.push(row.nodeId);
    }
    return { nodeIds: undone };
  });
}

/** Comments count too: a comment that was added since then would be lost as well. */
const sameContent = (a: Uint8Array, b: Uint8Array) => JSON.stringify(toJSON(a)) === JSON.stringify(toJSON(b));

/** Trims to about CONTEXT characters each side, moving the cuts out to whitespace so no word is split. */
function excerpt(text: string, match: { start: number; end: number }): SearchHit["excerpts"][number] {
  let from = Math.max(0, match.start - CONTEXT);
  let to = Math.min(text.length, match.end + CONTEXT);
  const space = text.slice(from, match.start).search(/\s/);
  if (from > 0 && space !== -1) from += space + 1;
  const back = text.slice(match.end, to).search(/\s\S*$/);
  if (to < text.length && back !== -1) to = match.end + back;
  return { text: text.slice(from, to), start: match.start - from, end: match.end - from };
}
