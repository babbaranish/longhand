import "server-only";
import { randomUUID } from "node:crypto";
import { copyFile, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Comment } from "@/lib/comments/comments";
import { MAX_MANUSCRIPT_CHAPTERS } from "@/lib/import-limits";
import { type ImportMode, type ImportPreview, type Project, TEXT_KINDS } from "@/lib/types";
import { nodeUpdate, projectCreate } from "@/lib/validation";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { assets, documents, documentVersions, entries, goals, links, nodes, projects, writingDays } from "@/server/db/schema";
import { AppError, notFound } from "@/server/errors";
import { parse } from "@/server/http";
import { toPlainText } from "@/server/manuscript/yjs";
import { transferFolder } from "@/server/portable/folder";
import { BadFile, type BookFile, clip, imageName, MAX_ZIP } from "@/server/portable/format";
import { parseJson } from "@/server/portable/json";
import { Backup } from "@/server/portable/read";
import { checkText, type ImageOf, toState } from "@/server/portable/text";
import { processSavedImage, removeImage, storeImage } from "./assets";
import { firstDraft } from "./drafts";
import { getProject } from "./projects";

/** Uploads kept for one writer. Starting another clears the oldest away, so one that was given up never blocks the next. */
const MAX_UPLOADS = 3;
/** Rows in one insert. */
const BATCH = 200;
const IMPORTED = " (imported)";

// An upload is one file, `<id>.<bytes promised>.upload`. How much has arrived is simply its size.
const nameOf = (id: string, bytes: number) => `${id}.${bytes}.upload`;
const missingUpload = () => notFound("That upload");
const incomplete = () => new AppError("conflict", "The file has not arrived completely. Choose it again to go on where it stopped.");

function checkSize(bytes: number) {
  if (bytes < 1) throw new AppError("invalid", "That file is empty.");
  if (bytes > MAX_ZIP) throw new AppError("too_large", "That file is larger than the 200 MB limit.");
}

/** A path for a new upload, after making room for it. */
async function place(userId: string, id: string, bytes: number): Promise<string> {
  checkSize(bytes);
  const folder = await transferFolder(userId);
  const uploads: { path: string; time: number }[] = [];
  for (const name of await readdir(folder)) {
    if (!name.endsWith(".upload")) continue;
    const path = join(folder, name);
    const info = await stat(path).catch(() => null);
    if (info) uploads.push({ path, time: info.mtimeMs });
  }
  const oldest = uploads.sort((a, b) => b.time - a.time).slice(MAX_UPLOADS - 1);
  for (const { path } of oldest) await rm(path, { force: true });
  return join(folder, nameOf(id, bytes));
}

async function findUpload(userId: string, id: string): Promise<{ path: string; bytes: number; received: number }> {
  const folder = await transferFolder(userId);
  const name = (await readdir(folder)).find((one) => one.startsWith(`${id}.`) && one.endsWith(".upload"));
  const info = name && (await stat(join(folder, name)).catch(() => null));
  if (!name || !info) throw missingUpload();
  return { path: join(folder, name), bytes: Number(name.split(".")[1]), received: info.size };
}

export async function startImport(userId: string, bytes: number): Promise<{ id: string }> {
  const id = randomUUID();
  await writeFile(await place(userId, id, bytes), "", { flag: "wx", mode: 0o600 });
  return { id };
}

/** For a file that is already on this server. It is copied: the caller deletes its own. */
export async function startImportFromFile(userId: string, path: string): Promise<{ id: string }> {
  const id = randomUUID();
  const { size } = await stat(path);
  await copyFile(path, await place(userId, id, size));
  return { id };
}

/** The part each upload is busy with. The app runs as one process, so this is enough to keep two parts apart. */
const receiving = new Map<string, Promise<unknown>>();

/** Adds a part when it starts where the last one ended. Otherwise nothing is written, and the answer says where to go on. */
export async function receivePart(userId: string, id: string, offset: number, part: Uint8Array): Promise<{ received: number }> {
  const before = receiving.get(id);
  const turn = (async () => {
    await before?.catch(() => {});
    return writePart(userId, id, offset, part);
  })();
  receiving.set(id, turn);
  try {
    return await turn;
  } finally {
    if (receiving.get(id) === turn) receiving.delete(id);
  }
}

async function writePart(userId: string, id: string, offset: number, part: Uint8Array): Promise<{ received: number }> {
  const upload = await findUpload(userId, id);
  if (offset !== upload.received || part.byteLength === 0) return { received: upload.received };
  const received = offset + part.byteLength;
  if (received > upload.bytes) throw new AppError("too_large", "That is more than the size of the file.");
  const file = await open(upload.path, "r+");
  try {
    for (let done = 0; done < part.byteLength; ) {
      done += (await file.write(part, done, part.byteLength - done, offset + done)).bytesWritten;
    }
  } finally {
    await file.close();
  }
  return { received };
}

export async function cancelImport(userId: string, id: string): Promise<void> {
  const upload = await findUpload(userId, id).catch(() => null);
  if (upload) await rm(upload.path, { force: true });
}

/** Where a book first came from. Copies of copies share it. */
const originOf = (book: { id: string; sourceId: string | null }) => book.sourceId ?? book.id;

/** The books here that came from the same one, the one to compare with or replace first. */
async function related(executor: Pick<Tx, "select">, userId: string, from: BookFile["project"]) {
  const rows = await executor
    .select({
      id: projects.id,
      title: projects.title,
      words: projects.wordCount,
      updatedAt: projects.updatedAt,
      deletedAt: projects.deletedAt,
    })
    .from(projects)
    .where(and(eq(projects.userId, userId), eq(sql`coalesce(${projects.sourceId}, ${projects.id})`, originOf(from))));
  const rank = (row: (typeof rows)[number]) => (row.deletedAt ? 2 : 0) + (row.id === from.id ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** Reads and checks the whole file, so that anything wrong with it shows here, before the writer chooses. */
export async function previewImport(userId: string, id: string): Promise<ImportPreview> {
  const upload = await findUpload(userId, id);
  if (upload.received !== upload.bytes) throw incomplete();
  try {
    const backup = await Backup.open(upload.path);
    try {
      const books: ImportPreview["books"] = [];
      const imageOf = (image: string) => (backup.hasImage(image) ? image : undefined);
      for (const bookId of backup.bookIds) {
        const book = await backup.book(bookId);
        const live = new Map(book.nodes.filter((node) => !node.deletedAt).map((node) => [node.id, node]));
        let words = 0;
        for await (const draft of backup.drafts(book, imageOf)) {
          if (draft.isPrimary && live.has(draft.nodeId)) words += written(draft.text, []).wordCount;
          for await (const version of draft.versions) void version;
        }
        const [same] = await related(db(), userId, book.project);
        books.push({
          sourceId: bookId,
          // It is added as a deleted book, so the writer should know where to look for it.
          title: book.project.deletedAt ? `${book.project.title} (deleted)` : book.project.title,
          words,
          chapters: [...live.values()].filter((node) => node.kind === "chapter").length,
          existing: same
            ? { id: same.id, title: same.title, words: same.words, updatedAt: same.updatedAt.toISOString(), deleted: same.deletedAt !== null }
            : null,
        });
      }
      const library = await backup.library();
      return {
        id,
        books,
        looseEntries: library?.entries.filter((entry) => !entry.deletedAt).length ?? 0,
        exportedAt: backup.exportedAt,
      };
    } finally {
      await backup.close();
    }
  } catch (error) {
    if (error instanceof BadFile) await rm(upload.path, { force: true });
    throw error;
  }
}

export interface ImportChoices {
  books: { sourceId: string; mode: ImportMode }[];
  looseEntries: boolean;
}

const UNSURE = "The connection to the database dropped while this was being added. Look on your shelf first: if the book is not there, choose the file again.";

/** Whether a transaction whose answer got lost was stored. null when the database can't tell. */
async function wasStored(transaction: string): Promise<boolean | null> {
  for (let tries = 0; tries < 5; tries++) {
    if (tries > 0) await new Promise((done) => setTimeout(done, 500));
    const status = await db()
      .execute<{ status: string | null }>(sql`select pg_xact_status(${transaction}::xid8) as status`)
      .then(({ rows }) => rows[0].status, () => null);
    if (status === "committed") return true;
    if (status === "aborted") return false;
  }
  return null;
}

/** Adds what was chosen in one transaction. Whatever goes wrong, nothing is added and no image stays behind. */
export async function confirmImport(userId: string, id: string, choices: ImportChoices): Promise<{ projectIds: string[] }> {
  const upload = await findUpload(userId, id);
  if (upload.received !== upload.bytes) throw incomplete();
  // Renamed while it is read, so a second click finds nothing and cannot add everything twice.
  const path = `${upload.path}.reading`;
  await rename(upload.path, path).catch(() => {
    throw missingUpload();
  });
  const images: string[] = [];
  let projectIds: string[] = [];
  let backup: Backup | undefined;
  /** Set when everything is written and only the commit is left. Until then a failure means that nothing was added. */
  let transaction: string | undefined;
  try {
    const opened = (backup = await Backup.open(path));
    await db().transaction(async (tx) => {
      projectIds = await addChosen(tx, userId, opened, choices, images);
      transaction = (await tx.execute<{ id: string }>(sql`select pg_current_xact_id()::text as id`)).rows[0].id;
    });
  } catch (error) {
    const stored = transaction ? await wasStored(transaction) : false;
    if (!stored) await backup?.close().catch(() => {});
    // The images and the file stay: the books may be there, and then they need them.
    if (stored === null) throw new AppError("conflict", UNSURE);
    if (!stored) {
      await Promise.allSettled(images.map(removeImage));
      await (error instanceof BadFile ? rm(path, { force: true }) : rename(path, upload.path)).catch(() => {});
      throw error;
    }
  }
  // The books are there now, so nothing from here on may undo them. A file that stays behind goes after a day.
  await backup?.close().catch(() => {});
  await rm(path, { force: true }).catch(() => {});
  return { projectIds };
}

async function addChosen(tx: Tx, userId: string, backup: Backup, choices: ImportChoices, images: string[]): Promise<string[]> {
  const [{ free }] = (
    await tx.execute<{ free: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${`longhand import ${userId}`}, 0)) as free`)
  ).rows;
  if (!free) throw new AppError("conflict", "Another file is still being added. Try again when it is done.");
  const chosen = choices.books.filter((book) => book.mode !== "skip");
  if (chosen.some((one) => !backup.bookIds.includes(one.sourceId)) || new Set(chosen.map((one) => one.sourceId)).size !== chosen.length) {
    throw new AppError("invalid", "A chosen book is not in this file. Open the file again.");
  }

  // Looked up before anything is added, so that two books of one origin in the same file both keep their writing days.
  const plans = [];
  for (const { sourceId, mode } of chosen) {
    const { project } = await backup.book(sourceId);
    const same = await related(tx, userId, project);
    plans.push({ sourceId, replaced: mode === "replace" ? same[0] : undefined, isNew: same.length === 0 });
  }
  const projectIds: string[] = [];
  const replacedIds = plans.flatMap(({ replaced }) => replaced?.id ?? []);
  for (const plan of plans) projectIds.push(await addBook(tx, userId, backup, plan, replacedIds, images));
  if (choices.looseEntries) await addLoose(tx, userId, backup, images);
  // Last of all, so that saves to the old books wait for a moment only, not for every text and image in the file.
  for (const [i, { replaced }] of plans.entries()) if (replaced) await putAway(tx, userId, replaced.id, projectIds[i]);
  return projectIds;
}

/** A text ready to store. Word counts are always worked out from the text itself. */
function written(text: ReturnType<typeof checkText>, comments: Comment[]) {
  const state = toState(text, comments);
  const plainText = toPlainText(state);
  return { state, plainText, wordCount: countWords(plainText) };
}

async function insertAll<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>) {
  for (let from = 0; from < rows.length; from += BATCH) await insert(rows.slice(from, from + BATCH));
}

/** Gives every image that is asked for a new id, and remembers which. */
function imageIds(backup: Backup) {
  const ids = new Map<string, string>();
  const imageOf: ImageOf = (image) => {
    if (!ids.has(image) && backup.hasImage(image)) ids.set(image, randomUUID());
    return ids.get(image);
  };
  return { ids, imageOf };
}

/** The file of an image goes first, so that its row never points at nothing. */
async function addImages(tx: Tx, userId: string, projectId: string | null, backup: Backup, ids: Map<string, string>, images: string[]) {
  for (const [from, id] of ids) {
    const image = await processSavedImage(await backup.read(imageName(from))).catch(() => {
      throw new BadFile("An image in this file is damaged, so nothing was added.");
    });
    images.push(id);
    await storeImage(id, image.bytes);
    const { width, height } = image;
    await tx.insert(assets).values({ id, userId, projectId, mime: "image/webp", bytes: image.bytes.byteLength, width, height });
  }
}

async function titleFor(tx: Tx, userId: string, title: string, replacedIds: string[]): Promise<string> {
  const [taken] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.userId, userId),
        eq(projects.title, title),
        isNull(projects.deletedAt),
        notInArray(projects.id, replacedIds),
      ),
    )
    .limit(1);
  return taken ? clip(title, 300 - IMPORTED.length) + IMPORTED : title;
}

async function addBook(
  tx: Tx,
  userId: string,
  backup: Backup,
  { sourceId: bookId, replaced, isNew }: { sourceId: string; replaced?: { id: string }; isNew: boolean },
  replacedIds: string[],
  images: string[],
): Promise<string> {
  const book = await backup.book(bookId);
  const projectId = randomUUID();
  const nodeIds = new Map(book.nodes.map((node) => [node.id, randomUUID() as string]));
  const { ids, imageOf } = imageIds(backup);
  const { coverAssetId, id, sourceId, ...fields } = book.project;
  // A deleted book stays deleted, but one that takes the place of a book here has to be there.
  const deletedAt = replaced ? null : fields.deletedAt;
  const title = deletedAt ? fields.title : await titleFor(tx, userId, fields.title, replacedIds);
  await tx.insert(projects).values({ ...fields, id: projectId, userId, title, deletedAt, sourceId: sourceId ?? id });
  await insertAll(book.nodes, (batch) =>
    tx.insert(nodes).values(
      batch.map((node) => ({
        ...node,
        id: nodeIds.get(node.id)!,
        projectId,
        parentId: node.parentId && nodeIds.get(node.parentId)!,
      })),
    ),
  );

  const live = new Set(book.nodes.filter((node) => !node.deletedAt).map((node) => node.id));
  const withText = new Set<string>();
  let wordCount = 0;
  for await (const { id: draftId, nodeId, text, comments, versions, ...info } of backup.drafts(book, imageOf)) {
    const newNodeId = nodeIds.get(nodeId)!;
    // The first draft of a chapter has the chapter's id, here as everywhere.
    const documentId = draftId === nodeId ? newNodeId : randomUUID();
    const draft = written(text, comments);
    await tx.insert(documents).values({ ...info, ...draft, id: documentId, nodeId: newNodeId });
    withText.add(nodeId);
    if (info.isPrimary && draft.wordCount > 0) {
      await tx.update(nodes).set({ wordCount: draft.wordCount }).where(eq(nodes.id, newNodeId));
      if (live.has(nodeId)) wordCount += draft.wordCount;
    }
    for await (const { text: old, comments: oldComments, ...version } of versions) {
      const { state, wordCount: words } = written(old, oldComments);
      await tx.insert(documentVersions).values({ ...version, documentId, state, wordCount: words });
    }
  }
  for (const node of book.nodes) {
    if (TEXT_KINDS.includes(node.kind) && !withText.has(node.id)) await firstDraft(tx, nodeIds.get(node.id)!);
  }

  await addEntries(tx, userId, projectId, book.entries, nodeIds, imageOf);
  await insertAll(book.goals, (batch) =>
    tx.insert(goals).values(
      batch.map((goal) => ({
        ...goal,
        userId,
        projectId,
        nodeId: goal.nodeId && nodeIds.get(goal.nodeId)!,
        // The target of a book goal is the book's own.
        targetWords: goal.kind === "book" ? null : goal.targetWords,
      })),
    ),
  );
  const cover = coverAssetId ? imageOf(coverAssetId) : null;
  await addImages(tx, userId, projectId, backup, ids, images);
  await tx.update(projects).set({ wordCount, coverAssetId: cover }).where(eq(projects.id, projectId));

  if (isNew) {
    // Any other book of the same origin already counts these days.
    await insertAll(book.writingDays, (batch) =>
      tx.insert(writingDays).values(batch.map((row) => ({ userId, projectId, day: row.day, wordsAdded: row.added, wordsRemoved: row.removed }))),
    );
  }
  return projectId;
}

/** Moves a replaced book to Deleted, and its writing days to the book that took its place. */
async function putAway(tx: Tx, userId: string, oldId: string, projectId: string) {
  const mine = and(eq(projects.id, oldId), eq(projects.userId, userId));
  // Waits for a save that is under way, so that its words move too.
  await tx.select({ id: projects.id }).from(projects).where(mine).for("update");
  await tx.update(writingDays).set({ projectId }).where(and(eq(writingDays.userId, userId), eq(writingDays.projectId, oldId)));
  await tx.update(projects).set({ deletedAt: new Date() }).where(and(mine, isNull(projects.deletedAt)));
}

async function addEntries(
  tx: Tx,
  userId: string,
  projectId: string | null,
  records: BookFile["entries"],
  nodeIds: Map<string, string>,
  imageOf: ImageOf,
) {
  const rows = records.map((record) => ({ record, id: randomUUID() as string }));
  await insertAll(rows, (batch) =>
    tx.insert(entries).values(
      batch.map(({ id, record }) => ({
        ...record,
        id,
        userId,
        projectId,
        data: { ...record.data, ...(record.data.portraitAssetId && { portraitAssetId: imageOf(record.data.portraitAssetId) }) },
      })),
    ),
  );
  const linked = rows.flatMap(({ id, record }) => record.nodeIds.map((nodeId) => ({ entryId: id, nodeId: nodeIds.get(nodeId)! })));
  await insertAll(linked, (batch) => tx.insert(links).values(batch));
}

/** Notes, characters and goals that belong to no book. A goal that is here already is not added again. */
async function addLoose(tx: Tx, userId: string, backup: Backup, images: string[]) {
  const library = await backup.library();
  if (!library) return;
  const { ids, imageOf } = imageIds(backup);
  await addEntries(tx, userId, null, library.entries, new Map(), imageOf);
  await addImages(tx, userId, null, backup, ids, images);

  const key = (goal: Pick<BookFile["goals"][number], "kind" | "title" | "targetWords" | "dueOn">) =>
    JSON.stringify([goal.kind, goal.title, goal.targetWords, goal.dueOn]);
  const here = await tx
    .select()
    .from(goals)
    .where(and(eq(goals.userId, userId), isNull(goals.projectId), isNull(goals.deletedAt)));
  const known = new Set(here.map(key));
  const missing = library.goals.filter((goal) => !known.has(key(goal)));
  await insertAll(missing, (batch) => tx.insert(goals).values(batch.map((goal) => ({ ...goal, userId, projectId: null }))));
}

const manuscript = z.strictObject({
  title: projectCreate.shape.title,
  chapters: z
    .array(z.strictObject({ title: nodeUpdate.shape.title.unwrap(), content: z.unknown() }))
    .min(1, "need at least one chapter")
    .max(MAX_MANUSCRIPT_CHAPTERS, `are more than ${MAX_MANUSCRIPT_CHAPTERS}, which is the limit`),
});

/** A new book from a Word, Markdown or text file that the browser has read. Its words were not written today. */
export async function importManuscript(userId: string, body: Uint8Array): Promise<Project> {
  let chapters: { title: string; id: string; text: ReturnType<typeof written> }[];
  let title: string;
  try {
    const input = parse(manuscript, parseJson(body, 200, true));
    title = input.title;
    chapters = input.chapters.map((chapter) => ({
      title: chapter.title,
      id: randomUUID(),
      text: written(checkText(chapter.content, () => undefined), []),
    }));
  } catch (error) {
    if (error instanceof BadFile) throw new AppError("invalid", "The text of this file could not be read, so nothing was added.");
    throw error;
  }

  const projectId = await db().transaction(async (tx) => {
    const wordCount = chapters.reduce((sum, chapter) => sum + chapter.text.wordCount, 0);
    const [project] = await tx
      .insert(projects)
      .values({ userId, title, status: "drafting", wordCount })
      .returning({ id: projects.id });
    const rows = chapters.map((chapter, position) => ({ ...chapter, position }));
    await insertAll(rows, (batch) =>
      tx.insert(nodes).values(
        batch.map((row) => ({
          id: row.id,
          projectId: project.id,
          section: "body" as const,
          kind: "chapter" as const,
          title: row.title,
          position: row.position,
          wordCount: row.text.wordCount,
        })),
      ),
    );
    for (const { id, text } of rows) await firstDraft(tx, id, text);
    return project.id;
  });
  return getProject(userId, projectId);
}

