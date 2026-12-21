import "server-only";
import { createHash } from "node:crypto";
import type { Node } from "@tiptap/pm/model";
import { and, eq, isNull } from "drizzle-orm";
import type { Comment } from "@/lib/comments/comments";
import { SECTIONS } from "@/lib/types";
import { db } from "@/server/db";
import { documents, nodes, projects } from "@/server/db/schema";
import { listImages, loadAsset } from "@/server/services/assets";
import { bookFile, type BookFile } from "./format";
import type { Backup } from "./read";
import { checkText, readText } from "./text";
import { bookRecord, Images } from "./write";

// Compares what a writer sees. Ids and dates are left out, because a book that came from a file has its own.

/** `key` is equal for things that are the same but for their images. Those are listed apart, in the order they appear in. */
export interface Look {
  key: string;
  images: string[];
}
type Entry = Pick<BookFile["entries"][number], "kind" | "title" | "body" | "data" | "tags" | "pinned">;
type Sum = (imageId: string) => Promise<string | undefined> | string | undefined;

const IMAGES = ["assetId", "portraitAssetId", "coverAssetId"];
const UNDATED = { createdAt: undefined, updatedAt: undefined };
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

function look(value: unknown): Look {
  const images: string[] = [];
  const json = JSON.stringify(value, (name, inner) => (IMAGES.includes(name) && inner ? images.push(inner) : inner));
  return { key: sha(json), images };
}

const byKey = (looks: Look[]) => looks.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

/** Opening an empty chapter gives it one blank paragraph. */
const isBlank = (text: Node | null) => text?.childCount === 1 && text.firstChild!.type.name === "paragraph" && text.firstChild!.childCount === 0;

export const draftLook = (draft: { name: string; isPrimary: boolean; text: Node | null; comments: Comment[] }) =>
  look([draft.name, draft.isPrimary, isBlank(draft.text) ? null : draft.text, [...draft.comments].sort((a, b) => (a.id < b.id ? -1 : 1))]);

/** The database keeps the fields of `data` in an order of its own. One that is null, such as a portrait that was taken away, is like none. */
export const entryLook = ({ kind, title, body, data, tags, pinned }: Entry, places: number[] = []) =>
  look([kind, title, body, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== null).sort()), tags, pinned, places]);

/** For a list of things to compare with each other: the images are told apart by what is in them. */
export const fullKey = async ({ key, images }: Look, sumOf: Sum) => [key, ...(await Promise.all(images.map(sumOf)))].join();

export const sumHere =
  (userId: string): Sum =>
  async (imageId) => {
    const image = await loadAsset(userId, imageId);
    return image ? sha(image.bytes) : undefined;
  };

/** The book as it is now. What is in Deleted does not count, and `drafts` holds only live drafts by their chapter. */
function bookLook(book: BookFile, drafts: Map<string, Look[]>): Look {
  const live = book.nodes
    .filter((node) => !node.deletedAt)
    // Plot points and chapters are each counted on their own, so they can have the same position.
    .sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || Number(a.kind === "plot") - Number(b.kind === "plot") || a.position - b.position);
  const children = Map.groupBy(live, (node) => node.parentId);
  const ordered = [...(children.get(null) ?? [])];
  // The list grows while it is walked, as in read.ts.
  for (const node of ordered) ordered.push(...(children.get(node.id) ?? []));
  const place = new Map(ordered.map((node, i) => [node.id, i]));

  const { project } = book;
  const looks = [
    look({ ...project, ...UNDATED, id: undefined, sourceId: undefined, lastOpenedAt: undefined, archivedAt: Boolean(project.archivedAt) }),
    ...ordered.flatMap((node) => [
      look({ ...node, ...UNDATED, id: undefined, position: undefined, parentId: node.parentId && place.get(node.parentId) }),
      ...byKey(drafts.get(node.id) ?? []),
    ]),
    ...byKey(
      book.entries
        .filter((entry) => !entry.deletedAt)
        .map((entry) => entryLook(entry, entry.nodeIds.flatMap((id) => place.get(id) ?? []).sort((a, b) => a - b))),
    ),
    ...byKey(
      book.goals.map(({ kind, title, targetWords, dueOn, nodeId, pausedAt, completedAt }) =>
        look([kind, title, targetWords, dueOn, nodeId && place.get(nodeId), Boolean(pausedAt), Boolean(completedAt)]),
      ),
    ),
  ];
  return { key: sha(looks.map(({ key }) => key).join()), images: looks.flatMap(({ images }) => images) };
}

/** Read in one snapshot, one text at a time, as a backup does. */
const lookHere = (userId: string, projectId: string): Promise<Look | null> =>
  db().transaction(
    async (tx) => {
      const [project] = await tx.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
      if (!project) return null;
      const images = new Images(await listImages(tx, userId));
      const book = bookFile.parse(await bookRecord(tx, userId, project, images));
      const rows = await tx
        .select({ id: documents.id })
        .from(documents)
        .innerJoin(nodes, eq(nodes.id, documents.nodeId))
        .where(and(eq(nodes.projectId, projectId), isNull(nodes.deletedAt), isNull(documents.deletedAt)));
      const drafts = new Map<string, Look[]>();
      for (const { id } of rows) {
        const [{ state, nodeId, name, isPrimary }] = await tx.select().from(documents).where(eq(documents.id, id));
        const { content, comments } = readText(state, images.use);
        const draft = draftLook({ name, isPrimary, comments, text: checkText(content, (image) => image) });
        drafts.set(nodeId, [...(drafts.get(nodeId) ?? []), draft]);
      }
      return bookLook(book, drafts);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

/** Whether a book here is just as it is in the file. Saved versions and what is in Deleted are not compared. */
export async function isSame(userId: string, projectId: string, backup: Backup, book: BookFile, drafts: Map<string, Look[]>): Promise<boolean> {
  try {
    const here = await lookHere(userId, projectId);
    const there = bookLook(book, drafts);
    if (here?.key !== there.key || here.images.length !== there.images.length) return false;
    const sumOf = sumHere(userId);
    for (const [i, image] of there.images.entries()) if ((await sumOf(here.images[i])) !== backup.imageSum(image)) return false;
    return true;
  } catch {
    // A chapter here that cannot be read is a reason to bring the book back, not to refuse the file.
    return false;
  }
}
