import "server-only";
import { randomUUID } from "node:crypto";
import { copyFile, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Comment } from "@/lib/comments/comments";
import { MAX_MANUSCRIPT_CHAPTERS } from "@/lib/import-limits";
import { type ImportChoices, type ImportPreview, type ImportResult, type Preferences, type Project, SHORTCUT_ACTIONS, TEXT_KINDS } from "@/lib/types";
import { nodeUpdate, preferencesUpdate, projectCreate } from "@/lib/validation";
import { countWords } from "@/lib/words";
import { db, type Tx } from "@/server/db";
import { assets, documents, documentVersions, entries, goals, links, nodes, preferences, projects, writingDays } from "@/server/db/schema";
import { AppError, notFound } from "@/server/errors";
import { parse } from "@/server/http";
import { toPlainText } from "@/server/manuscript/yjs";
import { transferFolder } from "@/server/portable/folder";
import { BadFile, type BookFile, clip, imageName, type LibraryFile, MAX_ZIP } from "@/server/portable/format";
import { parseJson } from "@/server/portable/json";
import { Backup } from "@/server/portable/read";
import { draftLook, entryLook, fullKey, isSame, type Look, sumHere } from "@/server/portable/same";
import { checkText, type ImageOf, toState } from "@/server/portable/text";
import { processSavedImage, removeImage, storeImage } from "./assets";
import { firstDraft } from "./drafts";
import { getProject } from "./projects";

/** Uploads kept for one writer. Starting another clears the oldest away, so one that was given up never blocks the next. */
const MAX_UPLOADS = 3;
/** Rows in one insert. */
const BATCH = 200;
const IMPORTED = / \(imported(?: \d+)?\)$/;
/** The most words that preferencesUpdate lets a dictionary have. */
const MAX_DICTIONARY = 10_000;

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
async function related(executor: Pick<Tx, "select">, userId: string, from: Origin) {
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
  const rank = (row: (typeof rows)[number]) => (row.deletedAt ? 4 : 0) + (row.id === from.id ? 0 : 2) + (row.title === from.title ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || b.updatedAt.getTime() - a.updatedAt.getTime());
}
type Origin = Pick<BookFile["project"], "id" | "sourceId" | "title">;

/**
 * For each book in the file the one here to compare with or replace. Two books in the file never share one here, or
 * replacing both would leave a copy behind. `family` is every book here that came from the same one.
 */
async function matchBooks(executor: Pick<Tx, "select">, userId: string, backup: Backup) {
  const books: (Origin & { deleted: boolean })[] = [];
  for (const bookId of backup.bookIds) {
    const { id, sourceId, title, deletedAt } = (await backup.book(bookId)).project;
    books.push({ id, sourceId, title, deleted: deletedAt !== null });
  }
  const taken = new Set<string>();
  const inFile = new Set(backup.bookIds);
  const matches = new Map<string, { existing: Awaited<ReturnType<typeof related>>[number] | undefined; family: string[]; idle: string[] }>();
  // The books that were on the shelf choose first.
  for (const book of books.sort((a, b) => Number(a.deleted) - Number(b.deleted))) {
    const family = await related(executor, userId, book);
    const existing = family.find((row) => !taken.has(row.id) && (row.id === book.id || !inFile.has(row.id)));
    if (existing) taken.add(existing.id);
    matches.set(book.id, { existing, family: family.map((row) => row.id), idle: family.filter((row) => row.deletedAt).map((row) => row.id) });
  }
  // In Deleted, and not the match of another book: writing days left there would be lost to the shelf.
  for (const match of matches.values()) match.idle = match.idle.filter((id) => id === match.existing?.id || !taken.has(id));
  return matches;
}

/** Reads and checks the whole file, so that anything wrong with it shows here, before the writer chooses. */
export async function previewImport(userId: string, id: string): Promise<ImportPreview> {
  const upload = await findUpload(userId, id);
  if (upload.received !== upload.bytes) throw incomplete();
  try {
    const backup = await Backup.open(upload.path);
    try {
      const books: ImportPreview["books"] = [];
      const matches = await matchBooks(db(), userId, backup);
      for (const bookId of backup.bookIds) {
        const book = await backup.book(bookId);
        const live = new Map(book.nodes.filter((node) => !node.deletedAt).map((node) => [node.id, node]));
        const pictures = new Set([book.project.coverAssetId, ...book.entries.map((entry) => entry.data.portraitAssetId)].filter(Boolean));
        const imageOf = (image: string) => (backup.hasImage(image) ? (pictures.add(image), image) : undefined);
        const { existing } = matches.get(bookId)!;
        const compared = existing && !existing.deletedAt && !book.project.deletedAt;
        const looks = new Map<string, Look[]>();
        let words = 0;
        let drafts = 0;
        let versions = 0;
        for await (const draft of backup.drafts(book, imageOf)) {
          const isLive = live.has(draft.nodeId) && !draft.deletedAt;
          if (isLive && draft.isPrimary) words += written(draft.text, []).wordCount;
          if (isLive && !draft.isPrimary) drafts++;
          if (isLive && compared) looks.set(draft.nodeId, [...(looks.get(draft.nodeId) ?? []), draftLook(draft)]);
          for await (const version of draft.versions) if (version && isLive) versions++;
        }
        const count = (kind: string) => book.entries.filter((entry) => entry.kind === kind && !entry.deletedAt).length;
        books.push({
          sourceId: bookId,
          title: book.project.title,
          words,
          chapters: [...live.values()].filter((node) => node.kind === "chapter").length,
          also: { drafts, versions, characters: count("character"), notes: count("note"), pictures: pictures.size },
          deleted: book.project.deletedAt !== null,
          existing: existing
            ? {
                id: existing.id,
                title: existing.title,
                words: existing.words,
                updatedAt: existing.updatedAt.toISOString(),
                deleted: existing.deletedAt !== null,
                same: Boolean(compared) && (await isSame(userId, existing.id, backup, book, looks)),
              }
            : null,
        });
      }
      const library = await backup.library();
      const loose = library && (await missingLoose(db(), userId, backup, library));
      const { dictionary, ...settings } = settingsIn(library);
      const [saved] = await db().select({ data: preferences.data }).from(preferences).where(eq(preferences.userId, userId));
      return {
        id,
        books,
        looseEntries: loose?.entries.filter((entry) => !entry.deletedAt).length ?? 0,
        looseGoals: loose?.goals.length ?? 0,
        dictionaryWords: missingWords(saved?.data.dictionary, dictionary).length,
        settings: Object.keys(settings).length > 0,
        firstUse: (await db().$count(projects, eq(projects.userId, userId))) === 0,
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
export async function confirmImport(userId: string, id: string, choices: ImportChoices): Promise<ImportResult> {
  const upload = await findUpload(userId, id);
  if (upload.received !== upload.bytes) throw incomplete();
  // Renamed while it is read, so a second click finds nothing and cannot add everything twice.
  const path = `${upload.path}.reading`;
  await rename(upload.path, path).catch(() => {
    throw missingUpload();
  });
  const images: string[] = [];
  let result: ImportResult | undefined;
  let backup: Backup | undefined;
  /** Set when everything is written and only the commit is left. Until then a failure means that nothing was added. */
  let transaction: string | undefined;
  try {
    const opened = (backup = await Backup.open(path));
    await db().transaction(async (tx) => {
      result = await addChosen(tx, userId, opened, choices, images);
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
  return result!;
}

async function addChosen(tx: Tx, userId: string, backup: Backup, choices: ImportChoices, images: string[]): Promise<ImportResult> {
  const [{ free }] = (
    await tx.execute<{ free: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${`longhand import ${userId}`}, 0)) as free`)
  ).rows;
  if (!free) throw new AppError("conflict", "Another file is still being added. Try again when it is done.");
  const chosen = choices.books.filter((book) => book.mode !== "skip");
  if (chosen.some((one) => !backup.bookIds.includes(one.sourceId)) || new Set(chosen.map((one) => one.sourceId)).size !== chosen.length) {
    throw new AppError("invalid", "A chosen book is not in this file. Open the file again.");
  }

  // Looked up before anything is added, so that two books of one origin in the same file both keep their writing days.
  const matches = await matchBooks(tx, userId, backup);
  const plans: { sourceId: string; replaced?: string; daysFrom: string[]; counted: Set<string> }[] = [];
  for (const { sourceId, mode, existingId } of chosen) {
    const { existing, family, idle } = matches.get(sourceId)!;
    if (mode === "replace" && existingId !== undefined && existingId !== existing?.id) {
      throw new AppError("conflict", "Your shelf has changed since this file was opened, so nothing was added. Choose the file again to see it as it is now.");
    }
    const daysFrom = existing?.deletedAt ? idle : mode === "replace" && existing ? [existing.id] : [];
    const others = family.filter((id) => !daysFrom.includes(id));
    const rows = await tx
      .selectDistinct({ day: writingDays.day })
      .from(writingDays)
      .where(and(eq(writingDays.userId, userId), inArray(writingDays.projectId, others)));
    plans.push({ sourceId, replaced: mode === "replace" ? existing?.id : undefined, daysFrom, counted: new Set(rows.map((row) => row.day)) });
  }
  const books: ImportResult["books"] = [];
  const replacedIds = plans.flatMap(({ replaced }) => replaced ?? []);
  const history: BookFile["writingDays"][] = [];
  /** Added just now under the title they have in the file. */
  const kept = new Set<string>();
  for (const { sourceId } of plans) {
    const { days, ...book } = await addBook(tx, userId, backup, sourceId, { replacedIds, kept }, images);
    books.push(book);
    history.push(days);
  }
  const library = await backup.library();
  const loose = choices.looseEntries && library ? await addLoose(tx, userId, backup, library, images) : { looseEntries: 0, looseGoals: 0 };
  // Last of all, so that saves to the old books wait for a moment only, not for every text and image in the file.
  for (const [i, { replaced, daysFrom, counted }] of plans.entries()) {
    for (const oldId of daysFrom) await moveDays(tx, userId, oldId, books[i].id);
    // A book that takes the place of another also brings the days that one never had. A second copy brings none.
    if (daysFrom.length > 0 || counted.size === 0) await addDays(tx, userId, books[i].id, history[i].filter((row) => !counted.has(row.day)));
    if (replaced) await putAway(tx, userId, replaced);
  }
  const settings = await addSettings(tx, userId, library, choices.settings ?? false);
  return { projectIds: books.map((book) => book.id), books, ...loose, ...settings };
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

type Beside = { replacedIds: string[]; kept: Set<string> };

/**
 * The title itself when no book on the shelf has it, else one that says it was imported, and which time. Two books that
 * share a title in the file also share it here.
 */
async function titleFor(tx: Tx, userId: string, title: string, { replacedIds, kept }: Beside): Promise<string> {
  const rows = await tx
    .select({ id: projects.id, title: projects.title })
    .from(projects)
    .where(and(eq(projects.userId, userId), isNull(projects.deletedAt), notInArray(projects.id, replacedIds)));
  if (!rows.some((row) => row.title === title && !kept.has(row.id))) return title;
  const taken = new Set(rows.map((row) => row.title));
  for (let time = 1; ; time++) {
    const end = time === 1 ? " (imported)" : ` (imported ${time})`;
    const free = clip(title.replace(IMPORTED, ""), 300 - end.length) + end;
    if (!taken.has(free)) return free;
  }
}

async function addBook(
  tx: Tx,
  userId: string,
  backup: Backup,
  bookId: string,
  beside: Beside,
  images: string[],
): Promise<ImportResult["books"][number] & { days: BookFile["writingDays"] }> {
  const book = await backup.book(bookId);
  const projectId = randomUUID();
  const nodeIds = new Map(book.nodes.map((node) => [node.id, randomUUID() as string]));
  const { ids, imageOf } = imageIds(backup);
  const { coverAssetId, id, sourceId, ...fields } = book.project;
  const title = await titleFor(tx, userId, fields.title, beside);
  if (title === fields.title) beside.kept.add(projectId);
  // Also a book that was in Deleted: whoever chooses it wants it back.
  await tx.insert(projects).values({ ...fields, id: projectId, userId, title, deletedAt: null, sourceId: sourceId ?? id });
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

  return { id: projectId, title, archived: fields.archivedAt !== null, days: book.writingDays };
}

/** Days from a file. A day that the book has by now stays as it is. */
async function addDays(tx: Tx, userId: string, projectId: string, days: BookFile["writingDays"]) {
  await insertAll(days, (batch) =>
    tx
      .insert(writingDays)
      .values(batch.map((row) => ({ userId, projectId, day: row.day, wordsAdded: row.added, wordsRemoved: row.removed })))
      .onConflictDoNothing(),
  );
}

/** Moves the writing days of a book that is not on the shelf any more to the book that took its place. */
async function moveDays(tx: Tx, userId: string, oldId: string, projectId: string) {
  // Waits for a save that is under way, so that its words move too.
  await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, oldId), eq(projects.userId, userId))).for("update");
  const days = await tx.delete(writingDays).where(and(eq(writingDays.userId, userId), eq(writingDays.projectId, oldId))).returning();
  const { wordsAdded, wordsRemoved } = writingDays;
  await insertAll(days, (batch) =>
    tx
      .insert(writingDays)
      .values(batch.map((row) => ({ ...row, projectId })))
      .onConflictDoUpdate({
        target: [writingDays.userId, writingDays.day, writingDays.projectId],
        set: { wordsAdded: sql`${wordsAdded} + excluded.words_added`, wordsRemoved: sql`${wordsRemoved} + excluded.words_removed` },
      }),
  );
}

async function putAway(tx: Tx, userId: string, oldId: string) {
  await tx.update(projects).set({ deletedAt: new Date() }).where(and(eq(projects.id, oldId), eq(projects.userId, userId), isNull(projects.deletedAt)));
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

/** The notes, characters and goals of no book that are not here yet. A note in Deleted here can come back. */
async function missingLoose(executor: Pick<Tx, "select">, userId: string, backup: Backup, library: LibraryFile) {
  const notes = await executor.select().from(entries).where(and(eq(entries.userId, userId), isNull(entries.projectId)));
  const all = new Set<string>();
  const live = new Set<string>();
  for (const note of notes) {
    const key = await fullKey(entryLook(note), sumHere(userId));
    all.add(key);
    if (!note.deletedAt) live.add(key);
  }
  const missing: LibraryFile["entries"] = [];
  for (const note of library.entries) {
    if (!(note.deletedAt ? all : live).has(await fullKey(entryLook(note), backup.imageSum))) missing.push(note);
  }

  const key = (goal: Pick<BookFile["goals"][number], "kind" | "title" | "targetWords" | "dueOn">) =>
    JSON.stringify([goal.kind, goal.title, goal.targetWords, goal.dueOn]);
  const here = await executor
    .select()
    .from(goals)
    .where(and(eq(goals.userId, userId), isNull(goals.projectId), isNull(goals.deletedAt)));
  const known = new Set(here.map(key));
  return { entries: missing, goals: library.goals.filter((goal) => !known.has(key(goal))) };
}

async function addLoose(tx: Tx, userId: string, backup: Backup, library: LibraryFile, images: string[]) {
  const missing = await missingLoose(tx, userId, backup, library);
  const { ids, imageOf } = imageIds(backup);
  await addEntries(tx, userId, null, missing.entries, new Map(), imageOf);
  await addImages(tx, userId, null, backup, ids, images);
  await insertAll(missing.goals, (batch) => tx.insert(goals).values(batch.map((goal) => ({ ...goal, userId, projectId: null }))));
  return { looseEntries: missing.entries.filter((entry) => !entry.deletedAt).length, looseGoals: missing.goals.length };
}

/** The settings in a file, each held to the rule for a change made in Settings. What breaks its rule is left out. */
function settingsIn(library: LibraryFile | null): Partial<Preferences> {
  // Copies to a folder belong to the computer, not to the library.
  const { shortcuts, ...rules } = preferencesUpdate.omit({ folderBackupHours: true }).shape;
  const good = (names: readonly string[], ruleOf: (name: string) => z.ZodType, saved: Record<string, unknown> = {}) =>
    Object.fromEntries(
      names.flatMap((name) => {
        const { data } = ruleOf(name).safeParse(saved[name]);
        return data === undefined ? [] : [[name, data]];
      }),
    );
  // One by one: an older version did not have every shortcut of today.
  const { data: keys } = z.record(z.string(), z.unknown()).safeParse(library?.preferences.shortcuts);
  const known = good(SHORTCUT_ACTIONS, () => shortcuts.unwrap().valueType, keys);
  return {
    ...good(Object.keys(rules), (name) => rules[name as keyof typeof rules], library?.preferences),
    ...(Object.keys(known).length > 0 && { shortcuts: known as Preferences["shortcuts"] }),
  };
}

const missingWords = (here: string[] = [], words: string[] = []) =>
  [...new Set(words).difference(new Set(here))].slice(0, Math.max(0, MAX_DICTIONARY - here.length));

/** Dictionary words are only ever added. The other settings change when the writer asked for them. */
async function addSettings(tx: Tx, userId: string, library: LibraryFile | null, wanted: boolean) {
  const { dictionary, ...rest } = settingsIn(library);
  const settings = wanted ? rest : {};
  const [row] = await tx.select({ data: preferences.data }).from(preferences).where(eq(preferences.userId, userId)).for("update");
  const here = row?.data ?? {};
  const words = missingWords(here.dictionary, dictionary);
  const changed = Object.keys(settings).length > 0;
  if (changed || words.length > 0) {
    const data: Partial<Preferences> = {
      ...here,
      ...settings,
      ...(settings.shortcuts && { shortcuts: { ...here.shortcuts, ...settings.shortcuts } }),
      ...(words.length > 0 && { dictionary: [...(here.dictionary ?? []), ...words] }),
    };
    await tx
      .insert(preferences)
      .values({ userId, data })
      .onConflictDoUpdate({ target: preferences.userId, set: { data, updatedAt: sql`now()` } });
  }
  return { settings: changed, dictionaryWords: words.length, theme: settings.theme ?? null };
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

