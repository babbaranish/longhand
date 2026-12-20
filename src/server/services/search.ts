import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { findMatches } from "@/lib/find";
import { flatten } from "@/lib/tree";
import type { SearchHit, SearchOptions } from "@/lib/types";
import { db, type Tx } from "@/server/db";
import { documents, nodes, projects } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { editText, toPlainText } from "@/server/manuscript/yjs";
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
  const texts = new Map(
    (
      await db()
        .select({ nodeId: documents.nodeId, text: documents.plainText })
        .from(documents)
        .innerJoin(nodes, eq(nodes.id, documents.nodeId))
        .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt), eq(documents.isPrimary, true)))
    ).map((row) => [row.nodeId, row.text]),
  );

  const hits: SearchHit[] = [];
  let total = 0;
  for (const node of flatten(await getTree(userId, projectId))) {
    const text = texts.get(node.id);
    if (text === undefined) continue;
    const matches = findMatches(text, options).slice(0, MAX_MATCHES - total);
    if (matches.length === 0) continue;
    total += matches.length;
    hits.push({
      nodeId: node.id,
      nodeTitle: node.title,
      count: matches.length,
      excerpts: matches.slice(0, EXCERPTS).map((match) => excerpt(text, match)),
    });
    if (total >= MAX_MATCHES) break;
  }
  return hits;
}

/** One transaction for the whole book: a "before_replace" version per changed chapter, then the edit. Primary drafts only. */
export async function replaceInProject(
  userId: string,
  projectId: string,
  input: { query: string; matchCase: boolean; wholeWord: boolean; replacement: string; nodeIds: string[]; day: string },
): Promise<{ changes: number; nodeIds: string[] }> {
  const options = { query: input.query, matchCase: input.matchCase, wholeWord: input.wholeWord };
  return db().transaction(async (tx: Tx) => {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)))
      .for("update");
    if (!project) throw notFound("The book");

    const ids = [...new Set(input.nodeIds.map((id) => id.toLowerCase()))];
    // Ordered locks: concurrent replaces take the same row order, so they cannot deadlock.
    const rows = await tx
      .select({ id: documents.id, nodeId: documents.nodeId, state: documents.state })
      .from(documents)
      .innerJoin(nodes, eq(nodes.id, documents.nodeId))
      .where(
        and(
          inArray(documents.nodeId, ids),
          eq(documents.isPrimary, true),
          eq(nodes.projectId, projectId),
          isNull(nodes.deletedAt),
        ),
      )
      .orderBy(asc(documents.nodeId))
      .for("update", { of: documents });
    if (rows.length !== ids.length) throw notFound("A chapter");

    let changes = 0;
    const changedIds: string[] = [];
    for (const row of rows) {
      if (findMatches(toPlainText(row.state), options).length === 0) continue;
      const edited = editText(row.state, (text) =>
        findMatches(text, options).map((match) => ({ ...match, insert: input.replacement })),
      );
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
