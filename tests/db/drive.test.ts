import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { driveFolders, preferences, projects, transfers, user } from "@/server/db/schema";
import {
  autoBackup, checkDrive, disconnectDrive, fileNameFor, getDrive, getDriveScript, importDriveFile, listDriveFiles, listTransfers,
  retryTransfer, saveDrive, setAutoBackup, startDueBackups, startTransfer, transferCreate,
} from "@/server/services/drive";
import { previewImport } from "@/server/services/imports";
import { createProject, touchProject } from "@/server/services/projects";
import { FakeGoogle, FOLDER, NO_SCOPE, OTHER_FOLDER, OTHER_SCRIPT_URL, SCRIPT_URL, sha256 } from "../drive/google";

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
    (await readdir(join(process.env.DATA_DIR!, "transfers")).catch(() => [])).filter((name) => name.startsWith("drive-"));
  const time = "2026-12-20 14.05";

  it("is set up in steps, and keeps the password locked", async () => {
    expect(await getDrive(owner)).toBeNull();
    await expect(getDriveScript(owner)).rejects.toThrow("Add the link");
    expect(await saveDrive(owner, { folder: FOLDER })).toEqual({
      folderId: FOLDER, scriptUrl: null, checkedAt: null, lastBackupAt: null, autoHours: null, nextBackupAt: null,
    });
    const script = await getDriveScript(owner);
    const secret = /const SECRET = "([^"]+)"/.exec(script)![1];
    const [row] = await db().select().from(driveFolders).where(eq(driveFolders.userId, owner));
    expect(row.secret).not.toContain(secret);

    google.deployWith("another-password");
    await expect(saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL })).rejects.toThrow("older password");
    expect(await getDrive(owner)).toMatchObject({ scriptUrl: null, checkedAt: null });

    google.deploy(script);
    google.refuseUploads = NO_SCOPE;
    await expect(saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL })).rejects.toThrow("allowAccess");
    expect(await getDrive(owner)).toMatchObject({ scriptUrl: null, checkedAt: null });
    google.refuseUploads = null;
    google.sharing = "ANYONE_WITH_LINK";
    const status = await saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL });
    expect(status).toMatchObject({ scriptUrl: SCRIPT_URL, check: { folder: "Novel backups", sharing: "ANYONE_WITH_LINK", account: "writer@example.test" } });
    expect(JSON.stringify(status)).not.toContain(secret);
    expect(await getDrive(stranger)).toBeNull();
  });

  it("asks for a new setup after a new server password", async () => {
    await connect();
    await db().update(driveFolders).set({ secret: "from another computer" }).where(eq(driveFolders.userId, owner));
    await expect(checkDrive(owner)).rejects.toThrow("Copy the script again");
    google.deploy(await getDriveScript(owner));
    await saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL });
    expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
  });

  describe("when two things happen at once", () => {
    /** Changes the row on a second connection, and lets go only when `act` waits for it. */
    async function during(change: Partial<typeof driveFolders.$inferInsert>, act: () => Promise<unknown>, meanwhile?: () => Promise<unknown>) {
      let result: Promise<unknown> | undefined;
      await db().transaction(async (tx) => {
        await tx.update(driveFolders).set(change).where(eq(driveFolders.userId, owner));
        result = act().catch((error: unknown) => error);
        await vi.waitFor(async () => {
          const { rows } = await tx.execute(sql`select 1 from pg_locks where not granted`);
          if (rows.length === 0) throw new Error("not waiting yet");
        }, { timeout: 5_000, interval: 10 });
        await meanwhile?.();
      });
      return result;
    }
    const stored = async () => (await db().select().from(driveFolders).where(eq(driveFolders.userId, owner)))[0];

    it("starts no backup while it disconnects", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 6 });
      const sent = google.uploads.size;
      let begun: unknown[] = [];
      await during({ autoHours: 6 }, () => disconnectDrive(owner), async () => {
        await startDueBackups();
        begun = await db().select().from(transfers).where(eq(transfers.userId, owner));
        // Were one started, it gets the time to be sent, so that it does not run on into the next test.
        if (begun.length > 0) await ended((begun[0] as { id: string }).id);
      });
      expect(begun).toEqual([]);
      expect(google.uploads.size).toBe(sent);
      expect(google.files).toEqual([]);
      expect(await waitingFiles()).toEqual([]);
      expect(await getDrive(owner)).toBeNull();
      // The place is free again.
      await connect();
      expect(await ended((await startTransfer(owner, { kind: "backup", projectId: bookId })).id)).toMatchObject({ status: "done" });
    });

    it.each([
      ["copying the script", () => getDriveScript(owner)],
      ["choosing a folder", () => saveDrive(owner, { folder: "YetAnotherFolder" })],
    ])("%s leaves a connection alone that has just been made", async (_, act) => {
      // The first setup: the check of the script ends in between.
      await saveDrive(owner, { folder: FOLDER });
      google.deploy(await getDriveScript(owner));
      const before = await stored();
      const live = { scriptUrl: SCRIPT_URL, checkedAt: new Date() };
      expect(await during(live, act)).toMatchObject({ code: "conflict", message: expect.stringContaining("Try again") });
      expect(await stored()).toEqual({ ...before, ...live });
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });

      // A change: the new script takes the place of the old one in between.
      await saveDrive(owner, { folder: OTHER_FOLDER });
      google.deploy(await getDriveScript(owner));
      const pending = await stored();
      const swap = { folderId: OTHER_FOLDER, secret: pending.pendingSecret!, pendingFolderId: null, pendingSecret: null };
      expect(await during(swap, act)).toMatchObject({ code: "conflict", message: expect.stringContaining("Try again") });
      expect(await stored()).toEqual({ ...pending, ...swap });
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
    });
  });

  describe("while something else is set up", () => {
    const backUp = async () => ended((await startTransfer(owner, { kind: "backup", projectId: null })).id);

    it("keeps the connection that works when the writer stops half-way", async () => {
      const live = await connect();
      const now = async () => {
        const { scriptUrl, checkedAt, folderId } = (await getDrive(owner))!;
        return { scriptUrl, checkedAt, folderId };
      };
      const before = await now();
      expect(before).toEqual({ folderId: FOLDER, scriptUrl: SCRIPT_URL, checkedAt: live.checkedAt });

      expect(await saveDrive(owner, { folder: OTHER_FOLDER })).toMatchObject({ folderId: OTHER_FOLDER });
      expect(await now()).toEqual(before);
      await expect(saveDrive(owner, { folder: OTHER_FOLDER, scriptUrl: OTHER_SCRIPT_URL })).rejects.toThrow("copy the script again first");
      const script = await getDriveScript(owner);
      expect(script).toContain(`"${OTHER_FOLDER}"`);
      expect(await now()).toEqual(before);
      expect(await backUp()).toMatchObject({ status: "done" });
      expect(google.files.map((file) => file.parents)).toEqual([[FOLDER]]);

      // The same folder again: only the folder that was typed is forgotten.
      await saveDrive(owner, { folder: FOLDER });
      expect(await getDriveScript(owner)).toContain(`"${FOLDER}"`);
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
    });

    it("changes to the new folder only after its script answered", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 12 });
      google.corrupt = true;
      const failed = await backUp();
      google.corrupt = false;
      expect(await backUp()).toMatchObject({ status: "done" });

      await saveDrive(owner, { folder: OTHER_FOLDER });
      google.deploy(await getDriveScript(owner), OTHER_SCRIPT_URL);
      google.refuseUploads = NO_SCOPE;
      await expect(saveDrive(owner, { folder: OTHER_FOLDER, scriptUrl: OTHER_SCRIPT_URL })).rejects.toThrow("allowAccess");
      google.refuseUploads = null;
      expect(await getDrive(owner)).toMatchObject({ folderId: FOLDER, scriptUrl: SCRIPT_URL, lastBackupAt: expect.any(String) });
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });

      const status = await saveDrive(owner, { folder: OTHER_FOLDER, scriptUrl: OTHER_SCRIPT_URL });
      expect(status).toMatchObject({ folderId: OTHER_FOLDER, scriptUrl: OTHER_SCRIPT_URL, autoHours: 12, lastBackupAt: null });
      expect(new Date(status.nextBackupAt!).getTime()).toBeLessThanOrEqual(Date.now());
      expect(await listTransfers(owner)).toHaveLength(2);
      await retryTransfer(owner, failed.id);
      expect(await ended(failed.id)).toMatchObject({ status: "done" });
      expect(google.files.at(-1)!.parents).toEqual([OTHER_FOLDER]);
      const [row] = await db().select().from(driveFolders).where(eq(driveFolders.userId, owner));
      expect(row).toMatchObject({ pendingFolderId: null, pendingSecret: null });
    });

    it("takes a new script for the same folder, or only another address", async () => {
      await connect();
      expect(await backUp()).toMatchObject({ status: "done" });
      const { lastBackupAt } = (await getDrive(owner))!;
      const text = await getDriveScript(owner);
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
      // The one in use, at another address, although a new one was copied and never deployed.
      vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) =>
        google.fetch(input === OTHER_SCRIPT_URL ? SCRIPT_URL : input, init));
      expect(await saveDrive(owner, { folder: FOLDER, scriptUrl: OTHER_SCRIPT_URL })).toMatchObject({ scriptUrl: OTHER_SCRIPT_URL });
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
      // And then the new one.
      google.deploy(text);
      await expect(checkDrive(owner)).rejects.toThrow("older password");
      expect(await saveDrive(owner, { folder: FOLDER, scriptUrl: SCRIPT_URL })).toMatchObject({ scriptUrl: SCRIPT_URL, lastBackupAt });
      expect(await checkDrive(owner)).toMatchObject({ folder: "Novel backups" });
    });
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
    for (const format of ["txt", "docx", "pdf", "epub"] as const) {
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
    await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "failed", error: expect.stringContaining("did not confirm") });
    expect(google.files).toHaveLength(2);

    // That one had arrived after all, so now it is only looked up.
    google.hideChecksum = false;
    const again = await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "done", fileName: again.fileName });
    expect(google.files).toHaveLength(2);
    expect(await waitingFiles()).toEqual([]);
  });

  it("does not send a file again and again when Google never gives a checksum", async () => {
    await connect();
    google.hideChecksum = true;
    const { id } = await startTransfer(owner, { kind: "backup", projectId: null, time });
    expect(await ended(id)).toMatchObject({ status: "failed", error: expect.stringContaining("did not confirm") });
    const [sent] = google.files;
    // Its size is not what was sent, so it is no copy to rely on.
    const whole = sent.bytes;
    sent.bytes = whole.subarray(1);
    await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "failed" });
    expect(google.files).toHaveLength(2);
    // The same size, but not the file that was sent last.
    sent.bytes = whole;
    google.files.pop();
    await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "failed" });
    expect(google.files).toHaveLength(2);

    await retryTransfer(owner, id);
    expect(await ended(id)).toMatchObject({ status: "done", error: null });
    expect(google.files).toHaveLength(2);
    const [row] = await db().select().from(transfers).where(eq(transfers.id, id));
    expect(row.driveFileId).toBe(google.files[1].id);
    expect(await waitingFiles()).toEqual([]);
  }, 60_000);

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

  describe("by itself", () => {
    const HOUR = 60 * 60 * 1000;
    const later = (hours: number) => startDueBackups(new Date(Date.now() + hours * HOUR));
    const all = async () => {
      await vi.waitFor(async () => {
        const found = await listTransfers(owner);
        if (found.some((one) => one.status === "running")) throw new Error("still running");
      }, { timeout: 15_000, interval: 30 });
      return listTransfers(owner);
    };

    it("is off until it is chosen, and needs a folder", async () => {
      await expect(setAutoBackup(owner, { autoHours: 24 })).rejects.toMatchObject({ code: "conflict" });
      await saveDrive(owner, { folder: FOLDER });
      await expect(setAutoBackup(owner, { autoHours: 24 })).rejects.toMatchObject({ code: "conflict" });
      expect(await connect()).toMatchObject({ autoHours: null, nextBackupAt: null });
      await later(1000);
      expect(await all()).toEqual([]);
      for (const wrong of [{ autoHours: 5 }, {}, { autoHours: "6" }, { autoHours: 6, userId: stranger }]) {
        expect(autoBackup.safeParse(wrong).success).toBe(false);
      }
      expect(autoBackup.safeParse({ autoHours: null }).success).toBe(true);
    });

    it("backs up when it is due and something changed", async () => {
      await connect();
      expect((await setAutoBackup(owner, { autoHours: 6 })).nextBackupAt).not.toBeNull();
      await startDueBackups();
      const [first, ...none] = await all();
      expect(first).toMatchObject({ status: "done", auto: true, kind: "backup", projectId: null });
      expect(none).toEqual([]);
      const next = new Date(new Date(first.createdAt).getTime() + 6 * HOUR).toISOString();
      expect(await getDrive(owner)).toMatchObject({ autoHours: 6, lastBackupAt: first.createdAt, nextBackupAt: next });

      // Opening a book is no change.
      await touchProject(owner, bookId);
      await later(7);
      expect(await all()).toHaveLength(1);
      await db().update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, bookId));
      await later(5);
      expect(await all()).toHaveLength(1);
      await later(7);
      expect(await all()).toHaveLength(2);

      // One made by hand counts as well.
      await db().insert(preferences).values({ userId: owner });
      await startTransfer(owner, { kind: "backup", projectId: null });
      expect(await all()).toHaveLength(3);
      await later(7);
      expect((await all()).map((one) => one.auto)).toEqual([false, true, true]);
    });

    it("tries a failed one again after an hour, on the same line", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 24 });
      google.refuseUploads = NO_SCOPE;
      await startDueBackups();
      const [failed] = await all();
      expect(failed).toMatchObject({ status: "failed", auto: true, error: expect.stringContaining("allowAccess") });
      await later(0.9);
      expect(await all()).toEqual([failed]);
      await later(1.1);
      const again = await all();
      expect(again).toMatchObject([{ id: failed.id, status: "failed" }]);
      expect(again[0].finishedAt).not.toBe(failed.finishedAt);

      // After one made by hand, the failed line is replaced and not added to.
      google.refuseUploads = null;
      await startTransfer(owner, { kind: "backup", projectId: null });
      await all();
      await createProject(owner, { title: "Another" });
      await later(25);
      expect((await all()).map(({ status, auto }) => [status, auto])).toEqual([["done", true], ["done", false]]);
      expect(await waitingFiles()).toEqual([]);
    });

    it("shows a failure when it can no longer read its password", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 24 });
      await db().update(driveFolders).set({ secret: "from another computer" }).where(eq(driveFolders.userId, owner));
      await startDueBackups();
      expect(await all()).toMatchObject([{ status: "failed", error: expect.stringContaining("Copy the script again") }]);
    });

    it("waits while another copy is on its way", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 24 });
      await startTransfer(owner, { kind: "export", projectId: bookId, format: "txt" });
      await startDueBackups();
      expect((await all()).map((one) => one.kind)).toEqual(["export"]);
      await startDueBackups();
      expect((await all()).map((one) => one.kind)).toEqual(["backup", "export"]);
    });

    it("stays on after another script or folder, and is forgotten after disconnecting", async () => {
      await connect();
      await setAutoBackup(owner, { autoHours: 168 });
      await getDriveScript(owner);
      // The old connection goes on until the new one answers.
      await startDueBackups();
      expect(await all()).toMatchObject([{ status: "done", auto: true }]);
      await saveDrive(owner, { folder: OTHER_FOLDER });
      google.deploy(await getDriveScript(owner));
      expect(await saveDrive(owner, { folder: OTHER_FOLDER, scriptUrl: SCRIPT_URL })).toMatchObject({ autoHours: 168 });
      // Nothing is in this folder yet, so nothing has to change first.
      await startDueBackups();
      expect(await all()).toHaveLength(2);
      expect(google.files.map((file) => file.parents)).toEqual([[FOLDER], [OTHER_FOLDER]]);
      await disconnectDrive(owner);
      expect(await connect()).toMatchObject({ autoHours: null });
    });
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
