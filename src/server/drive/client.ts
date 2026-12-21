import { open } from "node:fs/promises";
import { z } from "zod";
import { AppError } from "../errors";
import { answerUrl, uploadUrl } from "./address";
import { SCRIPT_VERSION } from "./script";

/** `retry`: the same request may work a moment later. The messages are for the writer and hold no address or secret. */
export class DriveError extends AppError {
  constructor(
    message: string,
    readonly retry = false,
    /** the script answered, but it has another password */
    readonly wrongSecret = false,
  ) {
    super("conflict", message);
    this.name = "DriveError";
  }
}

export interface DriveAccess {
  scriptUrl: string;
  secret: string;
}

const MB = 1024 * 1024;
const MAX_HOPS = 3;
/** A piece of 4 MB is 5.4 MB as base64. A Google document comes whole: Google exports at most 10 MB, so 13.4 MB. */
const MAX_ANSWER = 16 * MB;
/** Google asks for multiples of 256 KB. */
const CHUNK = 4 * MB;
const ANSWER_TIME = 90_000;
const CHUNK_TIME = 5 * 60_000;
const TRIES = 6;

const UNREACHABLE = "Google Drive can't be reached. Check the internet connection and try again.";
const SETUP_AGAIN = "Go through the steps in Settings again.";
const NOT_OURS =
  "The script did not answer the way it should. Check that the address is right, and that you deployed the newest version of the script and allowed the access Google asked for.";
const NEW_SCRIPT =
  "Longhand has a newer version of the script. Copy the script again in Settings, deploy it as a new version, and allow the access Google asks for.";
const BUSY = "Google is busy at the moment. Try again in a few minutes.";

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** 1, 2, 4, 8 and 16 seconds, each a little different. */
const backoff = (failures: number) => 1_000 * 2 ** (failures - 1) * (1 + Math.random() / 4);

export interface Waiting {
  wait?: (ms: number) => Promise<void>;
}

export async function withRetries<T>(act: () => Promise<T>, { wait = pause }: Waiting = {}): Promise<T> {
  for (let failures = 1; ; failures++) {
    try {
      return await act();
    } catch (error) {
      if (!(error instanceof DriveError && error.retry) || failures >= TRIES) throw error;
      await wait(backoff(failures));
    }
  }
}

/* ---- The script ---- */

/** Version 1 of the script left the version out. */
const failed = z.object({ ok: z.literal(false), error: z.string().max(40), status: z.number().nullish(), version: z.number().optional() });
const answered = z.object({ ok: z.literal(true), version: z.number() });

const WHY: Record<string, string> = {
  secret: "The script has an older password than Longhand. Copy the script again in Settings and deploy it as a new version.",
  full: "Your Google storage is full. Make some room there, then try again.",
  service:
    "The Drive API is not turned on for the script. In the script, add it under Services, then deploy a new version. If you did that just now, wait a few minutes and try again.",
  scope:
    "Google does not let the script save files yet. Open the script, choose allowAccess in the list next to Debug, press Run, and allow everything Google asks for. Then try again.",
  folder:
    "The script can't find the folder. Check that the folder was not deleted, and that the script is in the Google account that has the folder.",
  readonly:
    "The Google account with the script may not add files to this folder. Ask the folder's owner to make that account an Editor, or choose a folder of your own.",
  quota: "The script has used up what Google allows in one day. Try again tomorrow.",
  not_found: "That file is not in the folder any more.",
};

/**
 * One question to the writer's script. Google answers with a redirect to a one-time address, which is fetched without
 * the password. A script cannot set a status code, so only JSON that says it worked counts as an answer.
 */
async function ask<T extends z.ZodType>(access: DriveAccess, question: { action: string; [more: string]: unknown }, shape: T): Promise<z.output<T>> {
  const signal = AbortSignal.timeout(ANSWER_TIME);
  const text = await reached(async () => {
    let response = await fetch(access.scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...question, secret: access.secret }),
      redirect: "manual",
      cache: "no-store",
      signal,
    });
    for (let hops = 0; response.status >= 300 && response.status < 400; hops++) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (location?.startsWith("https://accounts.google.com/")) {
        throw new DriveError("Google asks for a sign-in at that address. In the script's deployment, set “Who has access” to “Anyone”.");
      }
      const next = answerUrl(location);
      if (!next || hops >= MAX_HOPS) throw new DriveError(NOT_OURS);
      response = await fetch(next, { redirect: "manual", cache: "no-store", signal });
    }
    if (response.status === 404) {
      await response.body?.cancel();
      throw new DriveError(`Google knows no script at that address. It may have been removed. ${SETUP_AGAIN}`);
    }
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel();
      throw new DriveError(BUSY, true);
    }
    return readCapped(response, MAX_ANSWER);
  });

  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    // An error page. Google sends these with status 200 as well.
    throw new DriveError(NOT_OURS);
  }
  const problem = failed.safeParse(answer);
  if (problem.success) {
    const { error, status, version } = problem.data;
    if (error !== "secret" && version !== SCRIPT_VERSION) throw new DriveError(NEW_SCRIPT);
    if (error === "busy") throw new DriveError(BUSY, true);
    const code = status ? ` (error ${status})` : "";
    const why = WHY[error] ?? `Google Drive did not accept that${code}. Check that you can open and change the folder.`;
    throw new DriveError(why, false, error === "secret");
  }
  const head = answered.safeParse(answer);
  if (!head.success) throw new DriveError(NOT_OURS);
  if (head.data.version !== SCRIPT_VERSION) {
    throw new DriveError(NEW_SCRIPT);
  }
  const body = shape.safeParse(answer);
  if (!body.success) throw new DriveError(NOT_OURS);
  return body.data;
}

/** Turns a broken connection or a timeout into words. The original error can hold the address, so it goes no further. */
async function reached<T>(act: () => Promise<T>): Promise<T> {
  try {
    return await act();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DriveError(UNREACHABLE, true);
  }
}

async function readCapped(response: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) break;
    size += part.value.byteLength;
    if (size > max) {
      await reader?.cancel();
      throw new DriveError(NOT_OURS);
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const session = z.object({ session: z.string().max(4_000) });
function sessionUrl(opened: z.output<typeof session>): URL {
  const url = uploadUrl(opened.session);
  if (!url) throw new DriveError(NOT_OURS);
  return url;
}

const checked = session.extend({ folder: z.string().max(1_000), sharing: z.string().max(40), account: z.string().max(320) });
/** Also fails when a file could not be sent: the script opens an upload for this, which is then left alone. */
export async function checkFolder(access: DriveAccess): Promise<{ folder: string; sharing: string; account: string }> {
  const { folder, sharing, account, ...opened } = await ask(access, { action: "check" }, checked);
  sessionUrl(opened);
  return { folder, sharing, account };
}

const size = z.coerce.number().int().min(0);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const fileId = z.string().regex(/^[\w-]{10,200}$/);
const remoteFile = z.object({
  id: fileId,
  name: z.string().max(2_000),
  mimeType: z.string().max(200),
  /** Google documents have none */
  size: size.optional(),
  sha256Checksum: hash.optional(),
  modifiedTime: z.iso.datetime({ offset: true }),
});
export type RemoteFile = z.output<typeof remoteFile>;
const page = z.object({ files: z.array(remoteFile).max(1_000), nextPageToken: z.string().max(4_000).optional() });

/** Newest first. Stops after `pages` hundred files, so a folder with far too many cannot keep the server busy. */
export async function listFolder(access: DriveAccess, pages = 10): Promise<RemoteFile[]> {
  const files: RemoteFile[] = [];
  let next: string | undefined;
  do {
    const found = await ask(access, { action: "list", ...(next && { page: next }) }, page);
    files.push(...found.files);
    next = found.nextPageToken;
  } while (next && --pages > 0);
  return files;
}

const piece = z.object({
  name: z.string().max(2_000),
  mimeType: z.string().max(200),
  data: z.base64(),
  next: z.number().int().positive().nullable(),
  size,
  sha256: hash.nullable(),
});
export const readPiece = (access: DriveAccess, id: string, from: number) =>
  ask(access, { action: "read", id, from }, piece);

export async function startUpload(
  access: DriveAccess,
  file: { name: string; mimeType: string; size: number },
): Promise<URL> {
  return sessionUrl(await ask(access, { action: "start", ...file }, session));
}

/* ---- The upload itself, straight to Google ---- */

const uploaded = z.object({ id: fileId, size: size.optional(), sha256Checksum: hash.optional() });
export type Uploaded = z.output<typeof uploaded>;

/**
 * Sends a file in pieces. After a broken connection it asks Google how much has arrived and goes on from there.
 * Rejects with a DriveError; `retry` then means that a new upload has to be started.
 */
export async function upload(
  url: URL,
  file: { path: string; size: number },
  onProgress: (bytes: number) => Promise<void>,
  { wait = pause }: Waiting = {},
): Promise<Uploaded> {
  const handle = await open(file.path, "r");
  try {
    let offset = 0;
    let failures = 0;
    // True when the last answer is unknown, so Google is asked before anything is sent.
    let unsure = false;
    for (;;) {
      const bytes = unsure ? Buffer.alloc(0) : Buffer.alloc(Math.min(CHUNK, file.size - offset));
      if (bytes.length > 0) await handle.read(bytes, 0, bytes.length, offset);
      const range = bytes.length > 0 ? `bytes ${offset}-${offset + bytes.length - 1}/${file.size}` : `bytes */${file.size}`;
      const answer = await send(url, bytes, range);

      if (answer.done) return answer.done;
      if (answer.arrived !== null) {
        if (answer.arrived > file.size) throw new DriveError(NOT_OURS);
        // Asking is no progress: without this, a connection that never carries a piece would be tried for ever.
        if (answer.arrived > offset) failures = 0;
        else if (!unsure) await wait(backoff(++failures));
        offset = answer.arrived;
        unsure = false;
        await onProgress(offset);
      } else {
        failures++;
        unsure = true;
      }
      if (failures >= TRIES) throw new DriveError(UNREACHABLE);
      if (failures > 0 && unsure) await wait(backoff(failures));
    }
  } finally {
    await handle.close();
  }
}

/** `arrived` null: no answer that can be trusted, ask again later. */
async function send(url: URL, bytes: Buffer, range: string): Promise<{ done: Uploaded | null; arrived: number | null }> {
  const unknown = { done: null, arrived: null };
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: "PUT",
      headers: { "Content-Range": range },
      body: new Uint8Array(bytes),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(CHUNK_TIME),
    });
    text = await readCapped(response, MB);
  } catch {
    return unknown;
  }
  const { status } = response;
  if (status === 308) {
    const last = /^bytes=0-(\d+)$/.exec(response.headers.get("range") ?? "")?.[1];
    return { done: null, arrived: last === undefined ? 0 : Number(last) + 1 };
  }
  if (status === 200 || status === 201) {
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {}
    const file = uploaded.safeParse(body);
    if (!file.success) throw new DriveError(NOT_OURS);
    return { done: file.data, arrived: null };
  }
  if (/storageQuotaExceeded/.test(text)) throw new DriveError(WHY.full);
  if (status === 429 || status >= 500 || /rateLimitExceeded/i.test(text)) return unknown;
  // Any other answer means that this upload is over, for example because it is too old.
  throw new DriveError("Google stopped the upload. Try again.", true);
}
