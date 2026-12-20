import "server-only";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { and, desc, eq, isNull, max, ne, notInArray } from "drizzle-orm";
import { z } from "zod";
import { EXPORT_FORMATS, TRANSFER_KINDS, type DriveFile, type DriveStatus, type ExportFormat, type Transfer } from "@/lib/types";
import { uuid } from "@/lib/validation";
import { db } from "@/server/db";
import { driveFolders, transfers } from "@/server/db/schema";
import { folderIdFrom, scriptUrlFrom } from "@/server/drive/address";
import { checkFolder, type DriveAccess, DriveError, listFolder, startUpload, upload, withRetries } from "@/server/drive/client";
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
}

export const driveSettings = z.strictObject({
  folder: z.string().min(1).max(2_000),
  scriptUrl: z.string().min(1).max(2_000).optional(),
});

const NOT_READY = "Google Drive is not set up yet. Go through the steps in Settings first.";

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
  // When it was started, not when it ended: what was written in between is not in it.
  const [last] = await db()
    .select({ at: max(transfers.createdAt) })
    .from(transfers)
    .where(
      and(eq(transfers.userId, userId), eq(transfers.kind, "backup"), eq(transfers.status, "done"), isNull(transfers.projectId)),
    );
  return {
    folderId: row.folderId,
    scriptUrl: row.scriptUrl,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    lastBackupAt: last?.at && last.at >= row.createdAt ? last.at.toISOString() : null,
  };
}

/** Stores the folder. With a script address, that is tried first and stored only when the script answers. */
export async function saveDrive(
  userId: string,
  input: z.output<typeof driveSettings>,
): Promise<DriveStatus & { check?: DriveCheck }> {
  const folderId = folderIdFrom(input.folder);
  const scriptUrl = input.scriptUrl === undefined ? null : scriptUrlFrom(input.scriptUrl);
  const row = await folderRow(userId);
  let check: DriveCheck | undefined;

  if (row?.folderId !== folderId) {
    if (scriptUrl) throw new AppError("conflict", "This is a new folder, so copy the script again first: the old one still saves to the other folder.");
    assertIdle(userId);
    const fresh = { folderId, secret: lockSecret(newSecret(), userId), scriptUrl: null, checkedAt: null, createdAt: new Date() };
    await db()
      .insert(driveFolders)
      .values({ userId, ...fresh })
      .onConflictDoUpdate({ target: driveFolders.userId, set: fresh });
  } else if (scriptUrl) {
    const { folder, sharing } = await checkFolder({ scriptUrl, secret: unlock(row, userId) });
    check = { folder, sharing };
    await db()
      .update(driveFolders)
      .set({ scriptUrl, checkedAt: new Date() })
      // Not if the script was made anew in the meantime: the one that answered then has the old password.
      .where(and(eq(driveFolders.userId, userId), eq(driveFolders.secret, row.secret)));
  }
  const status = await getDrive(userId);
  if (!status) throw new AppError("conflict", NOT_READY);
  return { ...status, ...(check && { check }) };
}

/** Asks the script again: the folder's name, and who can open it. */
export async function checkDrive(userId: string): Promise<DriveCheck> {
  const { folder, sharing } = await checkFolder(await readyAccess(userId));
  return { folder, sharing };
}

/** Text for script.google.com with a new password in it. A script that was copied earlier stops working. */
export async function getDriveScript(userId: string): Promise<string> {
  assertIdle(userId);
  const secret = newSecret();
  const [row] = await db()
    .update(driveFolders)
    .set({ secret: lockSecret(secret, userId), checkedAt: null })
    .where(eq(driveFolders.userId, userId))
    .returning({ folderId: driveFolders.folderId });
  if (!row) throw new AppError("conflict", "Add the link to your folder first.");
  return buildScript(row.folderId, secret);
}

export async function disconnectDrive(userId: string): Promise<void> {
  assertIdle(userId);
  await db().delete(driveFolders).where(eq(driveFolders.userId, userId));
  // Copies that failed or were cut off left the book on this server for another try.
  const left = await db()
    .select({ id: transfers.id })
    .from(transfers)
    .where(and(eq(transfers.userId, userId), ne(transfers.status, "done")));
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

export async function startTransfer(userId: string, input: z.output<typeof transferCreate>): Promise<Transfer> {
  const id = randomUUID();
  return launch(userId, id, async () => {
    await readyAccess(userId);
    const title = input.projectId ? (await getProject(userId, input.projectId)).title : "All books";
    const fileName = fileNameFor(title, input.time ?? serverTime(), input.format ?? "longhand");
    const [row] = await db()
      .insert(transfers)
      .values({ id, userId, projectId: input.projectId, kind: input.kind, fileName })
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
        ...(!kept && { createdAt: new Date(), fileName: found.fileName.replace(/\d{4}-\d\d-\d\d \d\d\.\d\d(?=\.\w+$)/, at) }),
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

  const there = left && (await withRetries(() => listFolder(access))).find((one) => one.sha256Checksum === file.sha256);
  const driveFileId = there ? there.id : await uploadChecked(access, row, { ...file, path });
  await store(row.id, { status: "done", driveFileId, bytesDone: file.size, finishedAt: new Date() });
  await rm(path, { force: true });
}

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
  // Google can take a moment to work out the checksum of a large file.
  const checksum =
    saved.sha256Checksum ?? (await withRetries(() => listFolder(access, 1))).find((one) => one.id === saved.id)?.sha256Checksum;
  if (!checksum) throw new DriveError("The file was sent, but Google did not confirm that it arrived whole. Try again to check it.");
  if (checksum !== file.sha256) {
    throw new DriveError(`The copy in Google Drive is damaged. Delete “${row.fileName}” there and try again.`);
  }
  return saved.id;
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
