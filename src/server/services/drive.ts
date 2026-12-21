import "server-only";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { and, desc, eq, gte, isNotNull, isNull, ne, notInArray, type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  AUTO_BACKUP_HOURS, EXPORT_FORMATS, TRANSFER_KINDS, type DriveFile, type DriveStatus, type ExportFormat, type Transfer,
} from "@/lib/types";
import { uuid } from "@/lib/validation";
import { db } from "@/server/db";
import {
  assets, documents, documentVersions, driveFolders, entries, goals, links, nodes, preferences, projects, transfers, writingDays,
} from "@/server/db/schema";
import { folderIdFrom, scriptUrlFrom } from "@/server/drive/address";
import { checkFolder, type DriveAccess, DriveError, listFolder, type RemoteFile, startUpload, upload, withRetries } from "@/server/drive/client";
import { isDue, nextBackup } from "@/server/drive/due";
import { canOpen, describeFile, download, makeFolder, nameOf, removeOldFiles, waitingFile } from "@/server/drive/files";
import { buildScript } from "@/server/drive/script";
import { lockSecret, newSecret, unlockSecret } from "@/server/drive/secret";
import { AppError, notFound } from "@/server/errors";
import { toDocx } from "@/server/export/docx";
import { loadBook } from "@/server/export/model";
import { toPdf } from "@/server/export/pdf";
import { toTxt } from "@/server/export/txt";
import { buildBackup } from "@/server/portable/write";
import { startImportFromFile } from "./imports";
import { getProject } from "./projects";

/* ---- The folder ---- */

/** `sharing` is Google's own word, such as PRIVATE or ANYONE_WITH_LINK. UNKNOWN when Google does not tell. */
export interface DriveCheck {
  folder: string;
  sharing: string;
  /** Email address of the Google account the script runs in. Empty when Google does not tell. Not for the log. */
  account: string;
}

export const driveSettings = z.strictObject({
  folder: z.string().min(1).max(2_000),
  scriptUrl: z.string().min(1).max(2_000).optional(),
});

const NOT_READY = "Google Drive is not set up yet. Go through the steps in Settings first.";
const COPIED_SINCE = "The script was copied again in the meantime. Deploy the newest one, then check again.";
const CHANGED_SINCE = "The connection to Google Drive changed in the meantime. Try again.";

async function folderRow(userId: string) {
  const [row] = await db().select().from(driveFolders).where(eq(driveFolders.userId, userId));
  return row;
}

function unlock(row: { secret: string }, userId: string): string {
  const secret = unlockSecret(row.secret, userId);
  if (secret) return secret;
  throw new AppError(
    "conflict",
    "Longhand can no longer read its password for the script. This happens after a move to another computer. Copy the script again in Settings and deploy it as a new version.",
  );
}

/** Everything needed to reach the script, or a message that says what is missing. */
async function readyAccess(userId: string): Promise<DriveAccess> {
  const row = await folderRow(userId);
  if (!row?.scriptUrl || !row.checkedAt) throw new AppError("conflict", NOT_READY);
  return { scriptUrl: row.scriptUrl, secret: unlock(row, userId) };
}

export async function getDrive(userId: string): Promise<DriveStatus | null> {
  const row = await folderRow(userId);
  if (!row) return null;
  const { last, failed } = await lastBackups(row);
  return {
    folderId: row.folderId,
    scriptUrl: row.scriptUrl,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    lastBackupAt: last?.createdAt.toISOString() ?? null,
    autoHours: row.autoHours,
    nextBackupAt: row.autoHours && nextBackup(timesOf(row, row.autoHours, last, failed)).toISOString(),
  };
}

type Folder = typeof driveFolders.$inferSelect;

/** Whether copies can be saved. What is set up after that waits next to it, until the new script has answered. */
const isLive = (row: Folder) => Boolean(row.scriptUrl && row.checkedAt);

/** Stores the folder. With a script address, that is tried first and stored only when the script answers. */
export async function saveDrive(
  userId: string,
  input: z.output<typeof driveSettings>,
): Promise<DriveStatus & { check?: DriveCheck }> {
  const folderId = folderIdFrom(input.folder);
  const check =
    input.scriptUrl === undefined
      ? void (await prepareFolder(userId, folderId))
      : await connectScript(userId, folderId, scriptUrlFrom(input.scriptUrl));
  const status = await getDrive(userId);
  if (!status) throw new AppError("conflict", NOT_READY);
  return { ...status, folderId, ...(check && { check }) };
}

/** Matches only while the row is as it was read. A check that ends in between makes another password the live one. */
const asRead = (row: Folder) =>
  and(eq(driveFolders.userId, row.userId), eq(driveFolders.secret, row.secret), isLive(row) ? undefined : isNull(driveFolders.checkedAt));

async function prepareFolder(userId: string, folderId: string): Promise<void> {
  const row = await folderRow(userId);
  if ((row?.pendingFolderId ?? row?.folderId) === folderId) return;
  const fresh = { folderId, secret: lockSecret(newSecret(), userId), scriptUrl: null, checkedAt: null, createdAt: new Date() };
  const pending = { pendingFolderId: folderId === row?.folderId ? null : folderId, pendingSecret: null };
  const stored = row
    ? await db().update(driveFolders).set(isLive(row) ? pending : fresh).where(asRead(row)).returning({ userId: driveFolders.userId })
    : await db().insert(driveFolders).values({ userId, ...fresh }).onConflictDoNothing().returning({ userId: driveFolders.userId });
  if (stored.length === 0) throw new AppError("conflict", CHANGED_SINCE);
}

async function connectScript(userId: string, folderId: string, scriptUrl: string): Promise<DriveCheck> {
  const row = await folderRow(userId);
  const pending = row?.pendingFolderId === folderId ? row.pendingSecret : null;
  const same = row?.folderId === folderId;
  if (!row || (!pending && !same)) {
    throw new AppError("conflict", "This is a new folder, so copy the script again first: the old one still saves to the other folder.");
  }
  const mine = eq(driveFolders.userId, userId);
  const answered = { scriptUrl, checkedAt: new Date() };

  if (pending) {
    try {
      const check = await checkFolder({ scriptUrl, secret: unlock({ secret: pending }, userId) });
      const stored = await db()
        .update(driveFolders)
        .set({
          ...answered, folderId, secret: pending, pendingFolderId: null, pendingSecret: null,
          // Backups in the old folder do not count for a new one.
          ...(!same && { createdAt: new Date() }),
        })
        // Not if the script was made anew in the meantime: the one that answered then has the old password.
        .where(and(mine, eq(driveFolders.pendingSecret, pending)))
        .returning({ folderId: driveFolders.folderId });
      if (stored.length === 0) throw new AppError("conflict", COPIED_SINCE);
      return check;
    } catch (error) {
      // Perhaps the new script was copied and never deployed, and only the address is another one.
      if (!same || !(error instanceof DriveError && error.wrongSecret)) throw error;
    }
  }
  const check = await checkFolder({ scriptUrl, secret: unlock(row, userId) });
  const stored = await db()
    .update(driveFolders)
    .set(answered)
    .where(and(mine, eq(driveFolders.secret, row.secret)))
    .returning({ folderId: driveFolders.folderId });
  if (stored.length === 0) throw new AppError("conflict", COPIED_SINCE);
  return check;
}

/** Asks the script again: the folder's name, who can open it, and whether files can be saved there. */
export async function checkDrive(userId: string): Promise<DriveCheck> {
  return checkFolder(await readyAccess(userId));
}

/**
 * Text for script.google.com with a new password in it. While a script is in use its password keeps working, until the
 * new script has answered. Of the scripts that were copied but not connected, only the last one can still be used.
 */
export async function getDriveScript(userId: string): Promise<string> {
  const row = await folderRow(userId);
  if (!row) throw new AppError("conflict", "Add the link to your folder first.");
  const secret = newSecret();
  const locked = lockSecret(secret, userId);
  const folderId = row.pendingFolderId ?? row.folderId;
  const stored = await db()
    .update(driveFolders)
    .set(isLive(row) ? { pendingFolderId: folderId, pendingSecret: locked } : { secret: locked })
    .where(asRead(row))
    .returning({ userId: driveFolders.userId });
  if (stored.length === 0) throw new AppError("conflict", CHANGED_SINCE);
  return buildScript(folderId, secret);
}

export async function disconnectDrive(userId: string): Promise<void> {
  assertIdle(userId);
  // Takes the one place for copies, so that none can start while this is going on. An id, as failCutOff compares it.
  running.set(userId, randomUUID());
  try {
    await db().delete(driveFolders).where(eq(driveFolders.userId, userId));
    // Copies that failed or were cut off left the book on this server for another try.
    const left = await db()
      .select({ id: transfers.id })
      .from(transfers)
      .where(and(eq(transfers.userId, userId), ne(transfers.status, "done")));
    await removeWaiting(left);
  } finally {
    running.delete(userId);
  }
}

async function removeWaiting(left: { id: string }[]) {
  for (const { id } of left) {
    await rm(waitingFile(id), { force: true });
    await rm(`${waitingFile(id)}.part`, { force: true });
  }
}

/* ---- Copies to the folder ---- */

/** The writer's own clock for the file's name, "2026-12-20 14.05". The server may be in another time zone. */
const time = z.string().regex(/^\d{4}-\d\d-\d\d \d\d\.\d\d$/).optional();
const request = z.strictObject({
  kind: z.enum(TRANSFER_KINDS),
  projectId: uuid.nullable(),
  format: z.enum(EXPORT_FORMATS).optional(),
  time,
});
export const transferRetry = z.strictObject({ time });
export const transferCreate = request
  .refine(({ kind, format }) => (kind === "export") === (format !== undefined), "Choose a format for an export.")
  .refine(({ kind, projectId }) => kind === "backup" || projectId !== null, "Choose a book to export.");

type Row = typeof transfers.$inferSelect;

const MIME: Record<ExportFormat | "longhand", string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  txt: "text/plain",
  longhand: "application/zip",
};

/** One at a time for each writer. Shared on globalThis because Next may load this file once for every route. */
const shared = globalThis as unknown as { longhandTransfers?: Map<string, string> };
const running = (shared.longhandTransfers ??= new Map());

function assertIdle(userId: string) {
  if (running.has(userId)) throw new AppError("conflict", "Another copy is on its way to Google Drive. Wait until it is done.");
}

const toTransfer = (row: Row): Transfer => ({
  id: row.id,
  projectId: row.projectId,
  kind: row.kind,
  status: row.status,
  fileName: row.fileName,
  bytesTotal: row.bytesTotal,
  bytesDone: row.bytesDone,
  error: row.error,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
  auto: row.auto,
});

/** Transfers that a restart cut off would otherwise look busy for ever. */
async function failCutOff(userId: string) {
  const busy = running.get(userId);
  await db()
    .update(transfers)
    .set({ status: "failed", finishedAt: new Date(), error: "Longhand was restarted before this was done. Try it again." })
    .where(
      and(eq(transfers.userId, userId), eq(transfers.status, "running"), busy ? notInArray(transfers.id, [busy]) : undefined),
    );
}

export async function listTransfers(userId: string): Promise<Transfer[]> {
  await failCutOff(userId);
  const rows = await db()
    .select()
    .from(transfers)
    .where(eq(transfers.userId, userId))
    .orderBy(desc(transfers.createdAt))
    .limit(20);
  return rows.map(toTransfer);
}

const two = (value: number) => String(value).padStart(2, "0");
const serverTime = (now = new Date()) =>
  `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;

/** "The Salt Road 2026-12-20 14.05.longhand", without characters that a computer refuses in a file name. */
export function fileNameFor(title: string, at: string, extension: string): string {
  const clean = [...title.replace(/[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/gu, " ").replace(/\s+/g, " ")]
    .slice(0, 120)
    .join("")
    .replace(/^[. ]+|[. ]+$/g, "");
  return `${clean || "Untitled"} ${at}.${extension}`;
}

export async function startTransfer(userId: string, input: z.output<typeof transferCreate>, auto = false): Promise<Transfer> {
  const id = randomUUID();
  return launch(userId, id, async () => {
    if (auto) await prepareAuto(userId);
    else await readyAccess(userId);
    const title = input.projectId ? (await getProject(userId, input.projectId)).title : "All books";
    const fileName = fileNameFor(title, input.time ?? serverTime(), input.format ?? "longhand");
    const [row] = await db()
      .insert(transfers)
      .values({ id, userId, projectId: input.projectId, kind: input.kind, fileName, auto, libraryState: await stateFor(userId, input) })
      .returning();
    return row;
  });
}

export async function retryTransfer(userId: string, id: string, at = serverTime()): Promise<Transfer> {
  return launch(userId, id, async () => {
    await readyAccess(userId);
    await failCutOff(userId);
    const mine = and(eq(transfers.id, id), eq(transfers.userId, userId));
    const [found] = await db().select().from(transfers).where(mine);
    if (!found) throw notFound("This copy");
    if (found.status !== "failed") throw new AppError("conflict", "This copy did not fail, so there is nothing to try again.");
    const kept = await stat(waitingFile(id)).catch(() => null);
    const [row] = await db()
      .update(transfers)
      .set({
        status: "running",
        error: null,
        bytesTotal: null,
        bytesDone: 0,
        finishedAt: null,
        updatedAt: new Date(),
        // Without the first file it is made again from today's text, so it gets today's date.
        ...(!kept && {
          createdAt: new Date(),
          driveFileId: null,
          libraryState: await stateFor(userId, found),
          fileName: found.fileName.replace(/\d{4}-\d\d-\d\d \d\d\.\d\d(?=\.\w+$)/, at),
        }),
      })
      .where(mine)
      .returning();
    return row;
  });
}

/** Claims the writer's one place, stores the row, and leaves the work going after the answer has been sent. */
async function launch(userId: string, id: string, prepare: () => Promise<Row>): Promise<Transfer> {
  assertIdle(userId);
  running.set(userId, id);
  let row: Row;
  try {
    await makeFolder();
    await removeOldFiles();
    row = await prepare();
  } catch (error) {
    running.delete(userId);
    throw error;
  }
  void work(row).finally(() => running.delete(userId));
  return toTransfer(row);
}

/** Never rejects. */
async function work(row: Row) {
  try {
    await send(row);
  } catch (error) {
    if (!(error instanceof AppError)) {
      const e = error as { name?: string; code?: string };
      // Name and code only: messages can carry titles, paths or addresses.
      console.error("drive transfer", e?.name, e?.code);
    }
    const message = error instanceof AppError ? error.message : "Something went wrong while making the copy. Try again.";
    await db()
      .update(transfers)
      .set({ status: "failed", error: message, finishedAt: new Date(), updatedAt: new Date() })
      .where(eq(transfers.id, row.id))
      // Left "running", it is reported as cut off the next time the list is read.
      .catch(() => {});
  }
}

async function send(row: Row) {
  const access = await readyAccess(row.userId);
  const path = waitingFile(row.id);

  // Still there when an earlier try failed. Its bytes are then in Google Drive already, or still have to go.
  const left = await describeFile(path);
  if (!left) await build(row, path);
  const file = left ?? (await describeFile(path));
  if (!file) throw new Error("the file was not made");
  await store(row.id, { bytesTotal: file.size, bytesDone: 0 });

  const there = left && (await withRetries(() => listFolder(access))).find((one) => arrived(one, file, row.driveFileId));
  const driveFileId = there ? there.id : await uploadChecked(access, row, { ...file, path });
  await store(row.id, { status: "done", driveFileId, bytesDone: file.size, finishedAt: new Date() });
  await rm(path, { force: true });
}

/**
 * Whether this is the file of an earlier try. Google gives a checksum only "if available". When there is still none for
 * the very file that was sent, the size has to do: sending it again each time would fill the Drive with copies.
 */
const arrived = (one: RemoteFile, file: { size: number; sha256: string }, sentId: string | null) =>
  one.sha256Checksum ? one.sha256Checksum === file.sha256 : one.id === sentId && one.size === file.size;

const store = (id: string, set: Partial<typeof transfers.$inferInsert>) =>
  db()
    .update(transfers)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(transfers.id, id));

const formatOf = (fileName: string) => fileName.slice(fileName.lastIndexOf(".") + 1) as ExportFormat | "longhand";

async function build(row: Row, path: string) {
  if (row.kind === "backup") {
    const backup = await buildBackup(row.userId, { projectId: row.projectId });
    await rename(backup.path, path);
    return;
  }
  if (!row.projectId) throw notFound("This book");
  const contents = await loadBook(row.userId, row.projectId);
  const format = formatOf(row.fileName);
  const made = format === "docx" ? await toDocx(contents) : format === "pdf" ? await toPdf(contents) : toTxt(contents);
  // Renamed when whole: after a crash, half a file must not be sent as if it were all of it.
  await writeFile(`${path}.part`, made, { mode: 0o600 });
  await rename(`${path}.part`, path);
}

/** Returns the new file's id, and only after Google's own checksum matched. */
async function uploadChecked(access: DriveAccess, row: Row, file: { path: string; size: number; sha256: string }): Promise<string> {
  const onProgress = async (bytesDone: number) => void (await store(row.id, { bytesDone }));
  const once = async () => {
    const url = await withRetries(() =>
      startUpload(access, { name: row.fileName, mimeType: MIME[formatOf(row.fileName)], size: file.size }),
    );
    return upload(url, file, onProgress);
  };
  const saved = await once().catch((error: unknown) => {
    // Google gave this upload up, so one new one is tried from the start.
    if (error instanceof DriveError && error.retry) return once();
    throw error;
  });
  // Stored before the checksum is looked at, so that trying again finds this file.
  await store(row.id, { driveFileId: saved.id });
  // Google can take a moment to work out the checksum of a large file.
  let checksum = saved.sha256Checksum;
  for (const wait of [0, 2_000, 5_000]) {
    if (checksum) break;
    await pause(wait);
    checksum = (await withRetries(() => listFolder(access, 1))).find((one) => one.id === saved.id)?.sha256Checksum;
  }
  if (!checksum) throw new DriveError("The file was sent, but Google did not confirm that it arrived whole. Try again to check it.");
  if (checksum !== file.sha256) {
    throw new DriveError(`The copy in Google Drive is damaged. Delete “${row.fileName}” there and try again.`);
  }
  return saved.id;
}

/* ---- Automatic backup ---- */

export const autoBackup = z.strictObject({ autoHours: z.literal(AUTO_BACKUP_HOURS).nullable() });

export async function setAutoBackup(userId: string, { autoHours }: z.output<typeof autoBackup>): Promise<DriveStatus> {
  const stored = await db()
    .update(driveFolders)
    .set({ autoHours })
    .where(and(eq(driveFolders.userId, userId), isNotNull(driveFolders.scriptUrl), isNotNull(driveFolders.checkedAt)))
    .returning({ userId: driveFolders.userId });
  const status = stored.length > 0 && (await getDrive(userId));
  if (!status) throw new AppError("conflict", NOT_READY);
  return status;
}

/** The last backup of everything since the folder was connected, and an automatic one that failed after it. */
async function lastBackups({ userId, createdAt }: Folder) {
  const newest = async (since: Date, which: SQL | undefined) => {
    const [row] = await db()
      .select()
      .from(transfers)
      .where(
        and(eq(transfers.userId, userId), eq(transfers.kind, "backup"), isNull(transfers.projectId), gte(transfers.createdAt, since), which),
      )
      .orderBy(desc(transfers.createdAt))
      .limit(1);
    return row as Row | undefined;
  };
  const last = await newest(createdAt, eq(transfers.status, "done"));
  const failed = await newest(last?.createdAt ?? createdAt, and(eq(transfers.status, "failed"), transfers.auto));
  return { last, failed };
}

const timesOf = (folder: Folder, autoHours: number, last?: Row, failed?: Row) => ({
  autoHours,
  connectedAt: folder.createdAt,
  // When it was started, not when it ended: what was written in between is not in it.
  lastBackupAt: last?.createdAt ?? null,
  failedAt: failed?.finishedAt ?? null,
});

/** Starts what is due. A writer whose last copy is still on its way gets a turn the next time. */
export async function startDueBackups(now = new Date()): Promise<void> {
  const folders = await db()
    .select()
    .from(driveFolders)
    .where(and(isNotNull(driveFolders.autoHours), isNotNull(driveFolders.scriptUrl), isNotNull(driveFolders.checkedAt)));
  for (const folder of folders) {
    if (running.has(folder.userId)) continue;
    try {
      await startIfDue(folder, now);
    } catch (error) {
      if (error instanceof AppError) continue;
      const e = error as { name?: string; code?: string };
      console.error("automatic backup", e?.name, e?.code);
    }
  }
}

async function startIfDue(folder: Folder, now: Date) {
  const { userId, autoHours } = folder;
  if (!autoHours) return;
  await failCutOff(userId);
  const { last, failed } = await lastBackups(folder);
  if (!isDue(timesOf(folder, autoHours, last, failed), now)) return;
  if (last?.libraryState === (await libraryState(userId))) return;
  if (failed) {
    await retryTransfer(userId, failed.id);
    return;
  }
  await startTransfer(userId, { kind: "backup", projectId: null }, true);
}

/**
 * Runs when the writer's one place is taken. A password that can't be read is no reason to stop here: the copy is then
 * stored as failed, because nobody is there to see the message.
 */
async function prepareAuto(userId: string) {
  // It may have been switched off or disconnected since the scheduler looked.
  const row = await folderRow(userId);
  if (!row?.autoHours || !isLive(row)) throw new AppError("conflict", NOT_READY);
  // Failures from before the last backup, or from another folder.
  const old = await db()
    .delete(transfers)
    .where(and(eq(transfers.userId, userId), eq(transfers.status, "failed"), transfers.auto))
    .returning({ id: transfers.id });
  await removeWaiting(old);
}

const stateFor = async (userId: string, { kind, projectId }: Pick<Row, "kind" | "projectId">) =>
  kind === "backup" && !projectId ? libraryState(userId) : null;

/**
 * A checksum that is another one after any change to what a backup holds. Postgres gives a row a new xmin with every
 * change, so this also sees changes without a new date, such as an import, which keeps the dates of its file.
 * Opening a book changes only last_opened_at, and that is no reason for a backup.
 */
async function libraryState(userId: string): Promise<string> {
  const rows = (table: PgTable) => sql`count(*) || ' ' || coalesce(sum(${table}.xmin::text::bigint), 0)`;
  const ofBooks = sql`join ${projects} on ${projects.id} = ${nodes.projectId} where ${projects.userId} = ${userId}`;
  const parts = [
    sql`select string_agg((to_jsonb(${projects}) - 'last_opened_at')::text, ' ' order by ${projects.id}) from ${projects} where ${projects.userId} = ${userId}`,
    sql`select ${rows(nodes)} from ${nodes} ${ofBooks}`,
    sql`select ${rows(documents)} from ${documents} join ${nodes} on ${nodes.id} = ${documents.nodeId} ${ofBooks}`,
    sql`select ${rows(documentVersions)} from ${documentVersions} join ${documents} on ${documents.id} = ${documentVersions.documentId} join ${nodes} on ${nodes.id} = ${documents.nodeId} ${ofBooks}`,
    sql`select ${rows(links)} from ${links} join ${entries} on ${entries.id} = ${links.entryId} where ${entries.userId} = ${userId}`,
    ...[entries, goals, assets, writingDays, preferences].map(
      (table) => sql`select ${rows(table)} from ${table} where ${table.userId} = ${userId}`,
    ),
  ].map((part) => sql`(${part})`);
  const { rows: found } = await db().execute<{ state: string }>(sql`select md5(concat_ws('|', ${sql.join(parts, sql`, `)})) as state`);
  return found[0].state;
}

/* ---- Files from the folder ---- */

/** The files Longhand can open, newest first. A Google document is listed as the Word file it arrives as. */
export async function listDriveFiles(userId: string): Promise<DriveFile[]> {
  return (await listFolder(await readyAccess(userId)))
    .map((file) => ({ id: file.id, name: nameOf(file), bytes: file.size ?? 0, modifiedAt: file.modifiedTime }))
    .filter((file) => canOpen(file.name));
}

export const driveFileId = z.string().regex(/^[\w-]{10,200}$/);

/** A Longhand file is handed to the import, which shows what is in it first. Other files are returned as they are. */
export async function importDriveFile(
  userId: string,
  id: string,
): Promise<{ importId: string } | { name: string; extension: string; bytes: Uint8Array<ArrayBuffer> }> {
  const file = await download(await readyAccess(userId), id);
  try {
    if (file.extension === "longhand") return { importId: (await startImportFromFile(userId, file.path)).id };
    return { name: file.name.slice(0, -file.extension.length - 1), extension: file.extension, bytes: new Uint8Array(await readFile(file.path)) };
  } finally {
    await rm(file.path, { force: true });
  }
}
