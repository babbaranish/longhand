import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { driveFolders, transfers, user } from "@/server/db/schema";
import {
  checkDrive, disconnectDrive, fileNameFor, getDrive, getDriveScript, importDriveFile, listDriveFiles, listTransfers,
  retryTransfer, saveDrive, startTransfer, transferCreate,
} from "@/server/services/drive";
import { previewImport } from "@/server/services/imports";
import { createProject } from "@/server/services/projects";
import { FakeGoogle, FOLDER, SCRIPT_URL, sha256 } from "../drive/google";

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Google Drive", () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  let google: FakeGoogle;
  let bookId: string;

  beforeAll(async () => {
    await db()
      .insert(user)
      .values([owner, stranger].map((id) => ({ id, name: "Test", email: `${id}@test.invalid` })));
    bookId = (await createProject(owner, { title: "The Salt: Road" })).id;
  });
  beforeEach(() => {
    google = new FakeGoogle();
    vi.stubGlobal("fetch", google.fetch);
  });
  afterEach(async () => {
    await db().delete(transfers).where(inArray(transfers.userId, [owner, stranger]));
    await db().delete(driveFolders).where(inArray(driveFolders.userId, [owner, stranger]));
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await db().delete(user).where(inArray(user.id, [owner, stranger]));
    await rm(join(process.env.DATA_DIR!, "transfers"), { recursive: true, force: true });
  });

  async function connect() {
    await saveDrive(owner, { folder: FOLDER });
    google.deploy(await getDriveScript(owner));
    return saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL });
  }
  const ended = (id: string) =>
    vi.waitFor(
      async () => {
        const found = (await listTransfers(owner)).find((transfer) => transfer.id === id);
        if (!found || found.status === "running") throw new Error("still running");
        return found;
      },
      { timeout: 15_000, interval: 30 },
    );
  const waitingFiles = async () =>
    (await readdir(join(process.env.DATA_DIR!, "transfers"))).filter((name) => name.startsWith("drive-"));
  const time = "2026-12-20 14.05";

  it("is set up in steps, and keeps the password locked", async () => {
    expect(await getDrive(owner)).toBeNull();
    await expect(getDriveScript(owner)).rejects.toThrow("Add the link");
    expect(await saveDrive(owner, { folder: FOLDER })).toEqual({ folderId: FOLDER, scriptUrl: null, checkedAt: null, lastBackupAt: null });
    const script = await getDriveScript(owner);
    const secret = /const SECRET = "([^"]+)"/.exec(script)![1];
    const [row] = await db().select().from(driveFolders).where(eq(driveFolders.userId, owner));
    expect(row.secret).not.toContain(secret);

    google.deployWith("another-password");
    await expect(saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL })).rejects.toThrow("older password");
    expect(await getDrive(owner)).toMatchObject({ scriptUrl: null, checkedAt: null });

    google.deploy(script);
    google.sharing = "ANYONE_WITH_LINK";
    const status = await saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL });
    expect(status).toMatchObject({ scriptUrl: SCRIPT_URL, check: { folder: "Novel backups", sharing: "ANYONE_WITH_LINK" } });
    expect(JSON.stringify(status)).not.toContain(secret);
    expect(await getDrive(stranger)).toBeNull();
  });

  it("asks for a new setup after another folder, a new script or a new server password", async () => {
    await connect();
    await getDriveScript(owner);
    await expect(checkDrive(owner)).rejects.toThrow("not set up yet");
    await connect();
    await saveDrive(owner, { folder: "AnotherFolder123" });
    expect(await getDrive(owner)).toMatchObject({ scriptUrl: null, checkedAt: null });
    await connect();
    await db().update(driveFolders).set({ secret: "from another computer" }).where(eq(driveFolders.userId, owner));
    await expect(checkDrive(owner)).rejects.toThrow("Copy the script again");
  });

  it("backs up everything and says so only after the checksum matched", async () => {
    await connect();
    const begun = await startTransfer(owner, { kind: "backup", projectId: null, time });
    expect(begun).toMatchObject({ status: "running", fileName: `All books ${time}.longhand`, bytesTotal: null });
    await expect(startTransfer(owner, { kind: "backup", projectId: null })).rejects.toThrow("Another copy");
    await expect(disconnectDrive(owner)).rejects.toThrow("Another copy");
    const done = await ended(begun.id);
    expect(done).toMatchObject({ status: "done", error: null });
    expect(done.bytesDone).toBe(done.bytesTotal);
    expect(google.files[0].name).toBe(begun.fileName);
    expect((await getDrive(owner))?.lastBackupAt).toBe(begun.createdAt);
    expect(await waitingFiles()).toEqual([]);
    await expect(retryTransfer(owner, begun.id)).rejects.toThrow("did not fail");
    await expect(retryTransfer(stranger, begun.id)).rejects.toThrow();
  });

  it("exports a book, and no book of someone else", async () => {
    await connect();
    for (const format of ["txt", "docx", "pdf"] as const) {
      const { id } = await startTransfer(owner, { kind: "export", projectId: bookId, format, time });
      expect(await ended(id)).toMatchObject({ status: "done", fileName: `The Salt Road ${time}.${format}`, projectId: bookId });
    }
    expect((await getDrive(owner))?.lastBackupAt).toBeNull();
    await expect(startTransfer(owner, { kind: "backup", projectId: randomUUID() })).rejects.toThrow("This book");
    await expect(startTransfer(stranger, { kind: "backup", projectId: bookId })).rejects.toThrow("not set up yet");
    expect(transferCreate.safeParse({ kind: "export", projectId: bookId }).success).toBe(false);
    expect(transferCreate.safeParse({ kind: "export", projectId: null, format: "pdf" }).success).toBe(false);
    expect(transferCreate.safeParse({ kind: "backup", projectId: null, format: "pdf" }).success).toBe(false);
    expect(transferCreate.safeParse({ kind: "backup", projectId: null, time: "../../x" }).success).toBe(false);
  });

  it("never calls a damaged or unconfirmed copy done, and does not send a file twice", async () => {
    await connect();
    google.corrupt = true;
    const { id } = await startTransfer(owner, { kind: "backup", projectId: bookId, time });
    expect(await ended(id)).toMatchObject({ status: "failed", error: expect.stringContaining("damaged") });
    expect((await waitingFiles()).length).toBe(1);

    // The same bytes are sent again, because the damaged file does not match them.
    google.corrupt = false;
    google.hideChecksum = true;
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const answer = await google.fetch(input, init);
      const isList = String(init.body ?? "").includes('"list"');
      if (isList) google.intercept = () => Response.json({ ok: true, version: 1, files: [] });
      else google.intercept = null;
      return answer;
    });
    await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "failed", error: expect.stringContaining("did not confirm") });
    expect(google.files).toHaveLength(2);

    // That one had arrived after all, so now it is only looked up.
    google.intercept = null;
    vi.stubGlobal("fetch", google.fetch);
    const again = await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "done", fileName: again.fileName });
    expect(google.files).toHaveLength(2);
    expect(await waitingFiles()).toEqual([]);
  });

  it("leaves no book behind on the server after disconnecting", async () => {
    await connect();
    google.corrupt = true;
    const { id } = await startTransfer(owner, { kind: "backup", projectId: bookId, time });
    await ended(id);
    expect(await waitingFiles()).toHaveLength(1);
    await disconnectDrive(stranger);
    expect(await waitingFiles()).toHaveLength(1);
    await disconnectDrive(owner);
    expect(await waitingFiles()).toEqual([]);
    expect(await getDrive(owner)).toBeNull();
  });

  it("fails what a restart cut off, and makes it again with a new date", async () => {
    await connect();
    const [row] = await db()
      .insert(transfers)
      .values({ userId: owner, projectId: null, kind: "backup", fileName: "All books 2026-12-01 08.00.longhand", createdAt: new Date("2026-12-01") })
      .returning();
    expect((await listTransfers(owner))[0]).toMatchObject({ status: "failed", error: expect.stringContaining("restarted") });
    expect(await listTransfers(stranger)).toEqual([]);
    await retryTransfer(owner, row.id, time);
    expect(await ended(row.id)).toMatchObject({ status: "done", fileName: `All books ${time}.longhand` });
  });

  it("lists the files it can open and hands them on", async () => {
    await connect();
    const { id } = await startTransfer(owner, { kind: "backup", projectId: bookId, time });
    const backup = await ended(id);
    const book = google.files[0];
    const notes = google.add("Notes.md", Buffer.from("# Hi"));
    google.add("photo.jpg", Buffer.from("x"));
    google.add("Draft", Buffer.from("word"), { mimeType: "application/vnd.google-apps.document" });
    expect((await listDriveFiles(owner)).map(({ name, bytes }) => [name, bytes])).toEqual([
      [backup.fileName, backup.bytesTotal],
      ["Notes.md", 4],
      ["Draft.docx", 0],
    ]);
    const begun = await importDriveFile(owner, book.id);
    if (!("importId" in begun)) throw new Error("not handed to the import");
    expect(await previewImport(owner, begun.importId)).toMatchObject({ books: [{ title: "The Salt: Road" }] });
    const file = await importDriveFile(owner, notes.id);
    expect(file).toMatchObject({ name: "Notes", extension: "md" });
    expect("bytes" in file && sha256(file.bytes)).toBe(sha256(notes.bytes));
    expect(await waitingFiles()).toEqual([]);
  });
});

it("makes file names every computer accepts", () => {
  const at = "2026-12-20 14.05";
  expect(fileNameFor('A/B\\C: "D"?*\u202e\n', at, "pdf")).toBe(`A B C D ${at}.pdf`);
  expect(fileNameFor("...", at, "txt")).toBe(`Untitled ${at}.txt`);
  expect(fileNameFor("海".repeat(300), at, "txt").length).toBe(120 + at.length + 5);
});
