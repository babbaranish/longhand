import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/server/errors";

const made = vi.hoisted(() => ({ buildBackup: vi.fn(), libraryState: vi.fn(async () => "a") }));
vi.mock("@/server/services/drive", () => ({ libraryState: made.libraryState }));
vi.mock("@/server/portable/write", () => ({ buildBackup: made.buildBackup }));
vi.mock("@/server/db", () => ({
  db: () => ({ select: () => ({ from: () => ({ limit: async () => [{ id: "writer" }] }) }) }),
  schema: { user: { id: "user.id" } },
}));
vi.mock("@/server/services/preferences", () => ({ getPreferences: async () => ({ folderBackupHours: 24 }) }));

const { folderStatus, isFolderDue, saveFolderCopy, startDueFolderBackup } = await import("@/server/folder-backup");

const HOUR = 60 * 60 * 1000;
const NAME = /^Longhand \d{4}-\d{2}-\d{2} \d{2}-\d{2}(-\d{2})?\.longhand$/;

let dir: string;
let source: string;
const saved = process.env.BACKUP_DIR;

/** A library copy as buildBackup would hand it over: a file in the transfer folder that the caller deletes. */
async function library(text = "library bytes") {
  const path = join(source, `${Math.random()}.backup`);
  await writeFile(path, text);
  return { name: "Untitled.longhand", path, bytes: text.length, sha256: "x" };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "longhand-folder-"));
  source = await mkdtemp(join(tmpdir(), "longhand-source-"));
  process.env.BACKUP_DIR = dir;
  made.buildBackup.mockImplementation(async () => library());
  // Names are sorted by their timestamp, so the clock is pinned: new copies must be the newest.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 22, 8, 0, 0));
});

afterEach(async () => {
  vi.useRealTimers();
  if (saved === undefined) delete process.env.BACKUP_DIR;
  else process.env.BACKUP_DIR = saved;
  await rm(dir, { recursive: true, force: true });
  await rm(source, { recursive: true, force: true });
});

describe("isFolderDue", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");

  it("is never due when off (0 hours)", () => {
    expect(isFolderDue({ hours: 0, newestMs: null, failedMs: null, nowMs: now })).toBe(false);
  });

  it("is due at once when there is no copy yet", () => {
    expect(isFolderDue({ hours: 24, newestMs: null, failedMs: null, nowMs: now })).toBe(true);
  });

  it("waits until the newest copy is older than the chosen hours", () => {
    const newestMs = now - 23 * HOUR;
    expect(isFolderDue({ hours: 24, newestMs, failedMs: null, nowMs: now })).toBe(false);
    expect(isFolderDue({ hours: 24, newestMs: now - 24 * HOUR, failedMs: null, nowMs: now })).toBe(true);
  });

  it("waits an hour after a failed try, even when the copy is old", () => {
    const newestMs = now - 30 * HOUR;
    expect(isFolderDue({ hours: 6, newestMs, failedMs: now - 30 * 60_000, nowMs: now })).toBe(false);
    expect(isFolderDue({ hours: 6, newestMs, failedMs: now - HOUR, nowMs: now })).toBe(true);
  });
});

describe("saving a copy", () => {
  it("writes one whole file with our name, mode 0600, and leaves no temporary file", async () => {
    const status = await saveFolderCopy("user-1");
    const [name] = (await readdir(dir)).filter((name) => name !== ".longhand-last");
    expect(name).toMatch(NAME);
    expect((await readdir(dir)).sort()).toEqual([".longhand-last", name]);
    expect((await stat(join(dir, name))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, name), "utf8")).toBe("library bytes");
    expect(status).toMatchObject({ ready: true, failed: false, lastBytes: "library bytes".length });
    expect(made.buildBackup).toHaveBeenCalledWith("user-1", { projectId: null });
  });

  it("removes the library file that buildBackup made", async () => {
    let path = "";
    made.buildBackup.mockImplementation(async () => {
      const file = await library();
      path = file.path;
      return file;
    });
    await saveFolderCopy("user-1");
    await expect(stat(path)).rejects.toThrow();
  });

  it("never replaces a file that is already there: seconds are added to the name", async () => {
    vi.setSystemTime(new Date(2026, 11, 22, 9, 30, 15));
    await writeFile(join(dir, "Longhand 2026-12-22 09-30.longhand"), "keep me");
    await saveFolderCopy("user-1");
    expect(await readFile(join(dir, "Longhand 2026-12-22 09-30.longhand"), "utf8")).toBe("keep me");
    expect(await readFile(join(dir, "Longhand 2026-12-22 09-30-15.longhand"), "utf8")).toBe("library bytes");
  });

  it("status reports the newest copy", async () => {
    await writeFile(join(dir, "Longhand 2026-12-01 08-00.longhand"), "older copy");
    await saveFolderCopy("user-1");
    const status = await folderStatus();
    expect(status.lastBytes).toBe("library bytes".length);
    expect(status.lastAt).not.toBeNull();
  });

  it("does not run two copies at once in one process", async () => {
    let finish!: () => void;
    made.buildBackup.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(library()))));
    const first = saveFolderCopy("user-1");
    await vi.waitFor(() => expect(made.buildBackup).toHaveBeenCalledTimes(1));
    await expect(saveFolderCopy("user-1")).rejects.toMatchObject({ code: "conflict" });
    finish();
    await first;
  });
});

describe("pruning", () => {
  it("keeps the newest 14 of ours and leaves foreign files, symlinks and folders alone", async () => {
    for (let i = 0; i < 16; i++) {
      await writeFile(join(dir, `Longhand 2026-11-${String(i + 1).padStart(2, "0")} 08-00.longhand`), `copy ${i}`);
    }
    await writeFile(join(dir, "notes.txt"), "mine");
    await writeFile(join(dir, "Longhand 2026-11-01 08-00.longhand.bak"), "not ours");
    await writeFile(join(source, "target.txt"), "outside");
    await symlink(join(source, "target.txt"), join(dir, "Longhand 2026-10-01 08-00.longhand"));
    await mkdir(join(dir, "Longhand 2026-10-02 08-00.longhand"));

    await saveFolderCopy("user-1");

    const left = (await readdir(dir)).filter((name) => name !== ".longhand-last");
    const ours = left.filter((name) => NAME.test(name));
    // 16 old plus the new copy, 14 kept. The symlink and the folder share our name but are not counted.
    expect(ours).toHaveLength(14 + 2);
    expect(left).toContain("notes.txt");
    expect(left).toContain("Longhand 2026-11-01 08-00.longhand.bak");
    expect(left).toContain("Longhand 2026-10-01 08-00.longhand");
    expect(await readFile(join(source, "target.txt"), "utf8")).toBe("outside");
    expect(left).toContain("Longhand 2026-10-02 08-00.longhand");
    expect(left).not.toContain("Longhand 2026-11-01 08-00.longhand");
    expect(left).not.toContain("Longhand 2026-11-02 08-00.longhand");
    expect(left).not.toContain("Longhand 2026-11-03 08-00.longhand");
  });
});

describe("not ready", () => {
  it("is not ready when BACKUP_DIR is unset, and a copy is refused with a clear error", async () => {
    delete process.env.BACKUP_DIR;
    expect(await folderStatus()).toEqual({ ready: false, lastAt: null, lastBytes: null, failed: false });
    const error = await saveFolderCopy("user-1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("conflict");
    expect(made.buildBackup).not.toHaveBeenCalled();
  });

  it("is not ready when the folder is missing or is a file", async () => {
    process.env.BACKUP_DIR = join(dir, "missing");
    expect((await folderStatus()).ready).toBe(false);
    const file = join(dir, "a-file");
    await writeFile(file, "");
    process.env.BACKUP_DIR = file;
    expect((await folderStatus()).ready).toBe(false);
  });
});

describe("failures", () => {
  it("are remembered until a copy works, then cleared", async () => {
    made.buildBackup.mockRejectedValueOnce(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
    const error = await saveFolderCopy("user-1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("server");
    expect((error as AppError).message).not.toContain("disk full");
    expect((await folderStatus()).failed).toBe(true);

    await saveFolderCopy("user-1");
    expect((await folderStatus()).failed).toBe(false);
  });
});

describe("automatic copies", () => {
  const count = async () => (await readdir(dir)).filter((name) => NAME.test(name)).length;

  it("are made when due, and only when something was written since the last one", async () => {
    await startDueFolderBackup();
    expect(await count()).toBe(1);
    const later = new Date(Date.now() + 100 * 24 * HOUR);
    vi.setSystemTime(later);
    await startDueFolderBackup(later);
    expect(await count()).toBe(1);
    made.libraryState.mockResolvedValue("b");
    await startDueFolderBackup(later);
    expect(await count()).toBe(2);
    made.libraryState.mockResolvedValue("a");
  });

  it("clears what a crash left behind, and replaces a link instead of following it", async () => {
    const part = (n: number) => `.0000000${n}-0000-4000-8000-000000000000.part`;
    const old = new Date(Date.now() - 48 * HOUR);
    for (const name of [part(1), part(2), "mine.part"]) await writeFile(join(dir, name), "x");
    await utimes(join(dir, part(1)), old, old);
    await utimes(join(dir, "mine.part"), old, old);
    const outside = join(source, "outside");
    await writeFile(outside, "keep");
    await symlink(outside, join(dir, ".longhand-last"));
    await saveFolderCopy("writer");
    const left = await readdir(dir);
    expect(left).not.toContain(part(1));
    expect(left).toEqual(expect.arrayContaining([part(2), "mine.part", ".longhand-last"]));
    expect(await readFile(outside, "utf8")).toBe("keep");
  });
});
