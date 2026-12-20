import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { env } from "../env";
import { type DriveAccess, DriveError, readPiece, withRetries, type Waiting } from "./client";

const DAY = 24 * 60 * 60 * 1000;
const NAME = /^drive-[0-9a-f-]{36}(\.part)?$/;
const folder = () => join(env().DATA_DIR, "transfers");

/** Where the file of one transfer waits. It stays after a failure, so that trying again sends exactly the same bytes. */
export const waitingFile = (id: string) => join(folder(), `drive-${id}`);

export async function makeFolder(): Promise<void> {
  await mkdir(folder(), { recursive: true, mode: 0o700 });
}

/** Files that nobody came back for. */
export async function removeOldFiles(): Promise<void> {
  for (const name of await readdir(folder()).catch(() => [])) {
    if (!NAME.test(name)) continue;
    const path = join(folder(), name);
    const found = await stat(path).catch(() => null);
    if (found && Date.now() - found.mtimeMs > DAY) await rm(path, { force: true });
  }
}

export async function describeFile(path: string): Promise<{ size: number; sha256: string } | null> {
  const found = await stat(path).catch(() => null);
  if (!found?.isFile()) return null;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return { size: found.size, sha256: hash.digest("hex") };
}

const GOOGLE_DOC = "application/vnd.google-apps.document";
/** Google hands its own documents over as Word files. */
export const nameOf = (file: { name: string; mimeType: string }) =>
  file.mimeType === GOOGLE_DOC ? `${file.name}.docx` : file.name;

const MB = 1024 * 1024;
const LIMITS: Record<string, number> = { longhand: 200 * MB, docx: 25 * MB, md: 5 * MB, txt: 5 * MB };
export const extensionOf = (name: string) => /\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
export const canOpen = (name: string) => Object.hasOwn(LIMITS, extensionOf(name));

/** Fetches a file from the folder in pieces. The caller deletes it. Nothing is returned unless it arrived whole. */
export async function download(
  access: DriveAccess,
  id: string,
  waiting: Waiting = {},
): Promise<{ path: string; name: string; extension: string }> {
  await makeFolder();
  const path = waitingFile(randomUUID());
  const handle = await open(path, "wx", 0o600);
  try {
    const hash = createHash("sha256");
    let received = 0;
    let first: { name: string; size: number; sha256: string | null } | undefined;
    let next: number | null = 0;
    while (next !== null) {
      const from: number = next;
      const piece = await withRetries(() => readPiece(access, id, from), waiting);
      if (!first) {
        const name = nameOf(piece);
        const limit = canOpen(name) ? LIMITS[extensionOf(name)] : null;
        if (limit === null) {
          throw new DriveError("Longhand can't open that kind of file. It opens Longhand, Word (.docx), Markdown (.md) and text (.txt) files.");
        }
        if (piece.size > limit) throw new DriveError(`That file is larger than the ${limit / MB} MB Longhand can open.`);
        first = { name, size: piece.size, sha256: piece.sha256 };
      } else if (piece.size !== first.size || piece.sha256 !== first.sha256) {
        throw new DriveError("The file was changed in Google Drive while it was being fetched. Try again.");
      }
      const bytes = Buffer.from(piece.data, "base64");
      received += bytes.length;
      // Also ends a script that keeps sending the same place over and over.
      if ((bytes.length === 0 && piece.next !== null) || received > first.size || (piece.next !== null && piece.next !== received)) throw new DriveError(DAMAGED);
      hash.update(bytes);
      await handle.write(bytes);
      next = piece.next;
    }
    if (!first || received !== first.size || (first.sha256 && hash.digest("hex") !== first.sha256)) throw new DriveError(DAMAGED);
    await handle.close();
    return { path, name: first.name, extension: extensionOf(first.name) };
  } catch (error) {
    await handle.close().catch(() => {});
    await rm(path, { force: true });
    throw error;
  }
}

const DAMAGED = "The file did not arrive in one piece, so it was not used. Try again.";
