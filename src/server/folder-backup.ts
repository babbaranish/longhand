import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, constants } from "node:fs";
import { access, lstat, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FolderBackupStatus } from "@/lib/types";
import { db, schema } from "@/server/db";
import { AppError } from "@/server/errors";
import { buildBackup } from "@/server/portable/write";
import { libraryState } from "@/server/services/drive";
import { getPreferences } from "@/server/services/preferences";

const HOUR = 60 * 60 * 1000;
const KEEP = 14;
const NOT_READY = "The backup folder is not set up. Ask the person who runs Longhand to connect it.";
const BUSY = "A copy is already being saved. Try again in a moment.";
const FAILED = "The copy could not be saved. Check that the backup folder is writable.";
/** The only names Longhand writes. Anything else in the folder is never touched. */
const NAME = /^Longhand (\d{4}-\d{2}-\d{2} \d{2}-\d{2})(-\d{2})?\.longhand$/;

/** Says what the newest copy holds, so that a time without writing does not push older copies out. */
const LAST = ".longhand-last";
/** A copy that is being written. One older than a day is left from a crash. */
const PART = /^\.[0-9a-f-]{36}\.part$/;

/** On globalThis because Next may load this file more than once: one lock and one memory of failures per process. */
const shared = globalThis as unknown as { longhandFolderBackup?: { busy: boolean; failedAt: number | null } };
const state = (shared.longhandFolderBackup ??= { busy: false, failedAt: null });

/** Due when the newest copy is older than the chosen hours (0 = off), and an hour has passed since a failed try. */
export function isFolderDue({
  hours,
  newestMs,
  failedMs,
  nowMs,
}: {
  hours: number;
  newestMs: number | null;
  failedMs: number | null;
  nowMs: number;
}): boolean {
  if (!hours) return false;
  const next = Math.max((newestMs ?? 0) + hours * HOUR, failedMs === null ? 0 : failedMs + HOUR);
  return nowMs >= next;
}

/** The folder from BACKUP_DIR when it can be read and written, otherwise null. Never throws, never logs. */
async function folder(): Promise<string | null> {
  const dir = process.env.BACKUP_DIR;
  if (!dir) return null;
  try {
    if (!(await stat(dir)).isDirectory()) return null;
    await access(dir, constants.R_OK | constants.W_OK);
    return dir;
  } catch {
    return null;
  }
}

interface Copy {
  path: string;
  /** Sortable: the minute, with seconds as 00 when the name has none. */
  key: string;
  mtimeMs: number;
  bytes: number;
}

/** Our copies, newest first. Only regular files count: a symlink or a folder with the same name is left alone. */
async function copies(dir: string): Promise<Copy[]> {
  const found: Copy[] = [];
  for (const name of await readdir(dir)) {
    const match = NAME.exec(name);
    if (!match) continue;
    const path = join(dir, name);
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile()) continue;
    found.push({ path, key: match[1] + (match[2] ?? "-00"), mtimeMs: info.mtimeMs, bytes: info.size });
  }
  return found.sort((a, b) => (a.key < b.key ? 1 : -1));
}

export async function folderStatus(): Promise<FolderBackupStatus> {
  const dir = await folder();
  const [newest] = dir ? await copies(dir) : [];
  return {
    ready: dir !== null,
    lastAt: newest ? new Date(newest.mtimeMs).toISOString() : null,
    lastBytes: newest?.bytes ?? null,
    failed: state.failedAt !== null,
  };
}

/** The name for now. Seconds are added when that minute's name is taken, so an existing file is never replaced. */
async function freeName(dir: string): Promise<string> {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const minute = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}-${two(now.getMinutes())}`;
  for (const stamp of [minute, `${minute}-${two(now.getSeconds())}`]) {
    const path = join(dir, `Longhand ${stamp}.longhand`);
    const taken = await lstat(path).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    if (!taken) return path;
  }
  throw new Error("no free name");
}

/** Renamed into place, so that a link with this name is replaced and never followed. */
async function noteLast(dir: string, note: string): Promise<void> {
  const part = join(dir, `.${randomUUID()}.part`);
  try {
    await writeFile(part, note, { flag: "wx", mode: 0o600 });
    await rename(part, join(dir, LAST));
  } finally {
    await rm(part, { force: true });
  }
}

async function readLast(dir: string): Promise<string | null> {
  const path = join(dir, LAST);
  const info = await lstat(path).catch(() => null);
  return info?.isFile() && info.size < 1000 ? readFile(path, "utf8").catch(() => null) : null;
}

/** Copies the whole library in under a new name. The copy appears there whole or not at all. */
async function writeCopy(dir: string, userId: string): Promise<void> {
  // Read first: what is written meanwhile makes the next copy due.
  const holds = await libraryState(userId);
  const made = await buildBackup(userId, { projectId: null });
  // Not our pattern, so a half-written copy is never listed or pruned as a backup.
  const part = join(dir, `.${randomUUID()}.part`);
  try {
    await pipeline(createReadStream(made.path), createWriteStream(part, { flags: "wx", mode: 0o600 }));
    const handle = await open(part, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    const path = await freeName(dir);
    await rename(part, path);
    // Without this note the next copy is only made a little too soon.
    await noteLast(dir, `${basename(path)}\n${holds}`).catch(() => undefined);
  } finally {
    await rm(part, { force: true });
    await rm(made.path, { force: true });
  }
  // The new copy is already safe, so a failure to prune is not a failed backup. It is tried again next time.
  await prune(dir).catch(() => undefined);
}

/** Keeps the newest copies. Deletes only our own regular files, never a symlink or anything else. */
async function prune(dir: string): Promise<void> {
  for (const old of (await copies(dir)).slice(KEEP)) await unlink(old.path).catch(() => undefined);
  for (const name of await readdir(dir)) {
    if (!PART.test(name)) continue;
    const info = await lstat(join(dir, name)).catch(() => null);
    if (info?.isFile() && Date.now() - info.mtimeMs > 24 * HOUR) await unlink(join(dir, name)).catch(() => undefined);
  }
}

/** One copy at a time per process. A failure is remembered, so that the next automatic try waits an hour. */
async function copyNow(userId: string, dir: string): Promise<void> {
  if (state.busy) throw new AppError("conflict", BUSY);
  state.busy = true;
  try {
    await writeCopy(dir, userId);
    state.failedAt = null;
  } catch (error) {
    state.failedAt = Date.now();
    if (error instanceof AppError) throw error;
    // Name and code only: messages can carry titles, paths or addresses.
    const e = error as { name?: string; code?: string };
    console.error("folder backup", e?.name, e?.code);
    throw new AppError("server", FAILED);
  } finally {
    state.busy = false;
  }
}

/** Saves a copy now for the signed-in writer. */
export async function saveFolderCopy(userId: string): Promise<FolderBackupStatus> {
  const dir = await folder();
  if (!dir) throw new AppError("conflict", NOT_READY);
  await copyNow(userId, dir);
  return folderStatus();
}

/** Saves a copy for the one account when one is due. Never rejects: a failure is logged and remembered. */
export async function startDueFolderBackup(now = new Date()): Promise<void> {
  const dir = await folder();
  if (!dir || state.busy) return;
  // Longhand has one account, so one copy of the library is kept in the folder.
  const [account] = await db().select({ id: schema.user.id }).from(schema.user).limit(1);
  if (!account) return;
  const { folderBackupHours } = await getPreferences(account.id);
  const [newest] = await copies(dir);
  const due = isFolderDue({
    hours: folderBackupHours,
    newestMs: newest?.mtimeMs ?? null,
    failedMs: state.failedAt,
    nowMs: now.getTime(),
  });
  if (!due) return;
  try {
    const last = newest && (await readLast(dir));
    if (last && last === `${basename(newest.path)}\n${await libraryState(account.id)}`) return;
    await copyNow(account.id, dir);
  } catch {
    // copyNow has logged it.
  }
}
