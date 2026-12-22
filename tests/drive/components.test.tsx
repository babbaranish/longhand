import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import { DEFAULT_PREFERENCES, type DriveStatus, type Transfer } from "@/lib/types";

vi.mock("@/components/backup/ImportDialog", () => ({ ImportDialog: () => null }));

import { BackupSection } from "@/components/backup/BackupSection";
import { AutoBackupSelect, ConnectDriveDialog, openSetup, type Setup, type SetupMode } from "@/components/backup/ConnectDriveDialog";
import {
  downloadIsOld, fileOf, fileTime, firstAutoHours, isConnected, isShared, lastDownload, nextBackupText, openDriveFile, setAutoBackup,
  transferText,
} from "@/components/backup/drive";
import { DriveButton } from "@/components/backup/DriveButton";
import { SharingNote } from "@/components/backup/SharingNote";
import { TransferRow } from "@/components/backup/TransferRow";

const transfer: Transfer = {
  id: "t", projectId: null, kind: "backup", status: "running", fileName: "All books.longhand", bytesTotal: null,
  bytesDone: 0, error: null, createdAt: "2026-12-20T14:05:00.000Z", finishedAt: null, auto: false,
};
const status: DriveStatus = {
  folderId: "old-folder", scriptUrl: "https://script.google.com/macros/s/old-script/exec", checkedAt: "2026-12-20T14:05:00.000Z",
  lastBackupAt: null, autoHours: null, nextBackupAt: null,
};
const row = (more: Partial<Transfer>) =>
  renderToStaticMarkup(<TransferRow transfer={{ ...transfer, ...more }} busy={false} onRetry={() => {}} />);

afterEach(() => vi.unstubAllGlobals());

describe("what a copy says about itself", () => {
  it("says saved only when the server is done", () => {
    const steps = [
      transfer,
      { ...transfer, bytesTotal: 10, bytesDone: 4 },
      { ...transfer, bytesTotal: 10, bytesDone: 10 },
      { ...transfer, status: "failed" as const, error: "No internet." },
    ].map(transferText);
    expect(steps).toEqual(["Getting it ready", "Sending", "Checking that it arrived whole", "Not saved. No internet."]);
    expect(transferText({ ...transfer, status: "done" })).toBe("Saved in Google Drive");
  });

  it("has a named progress bar, and Retry only after a failure", () => {
    expect(row({ bytesTotal: 10, bytesDone: 4 })).toMatch(/<progress aria-label="Progress of All books.longhand"[^>]*max="10"[^>]*value="4"/);
    expect(row({})).not.toContain("Retry");
    expect(row({ status: "done" })).not.toMatch(/Retry|<progress/);
    expect(row({ status: "failed", error: "No internet." })).toContain("Retry");
  });

  it("says that it was made by itself", () => {
    expect(row({ auto: true, status: "done" })).toContain("Automatic, ");
    expect(row({ status: "done" })).not.toContain("Automatic");
  });

  it("can be brought back when it is done, and only where that is offered", () => {
    const withRestore = (more: Partial<Transfer>) =>
      renderToStaticMarkup(<TransferRow transfer={{ ...transfer, ...more }} busy={false} onRetry={() => {}} onRestore={() => {}} />);
    expect(withRestore({ status: "done" })).toMatch(/Restore<span class="sr-only">: All books.longhand/);
    expect(withRestore({})).not.toContain("Restore");
    expect(withRestore({ status: "failed" })).not.toContain("Restore");
    expect(row({ status: "done" })).not.toContain("Restore");
  });

  it("is found in the folder by its name, and by its time when two have the same name", () => {
    const file = (id: string, name: string, modifiedAt: string) => ({ id, name, modifiedAt, bytes: 1 });
    const done = { ...transfer, status: "done" as const, finishedAt: "2026-12-20T14:06:00.000Z" };
    const files = [
      file("other", "Road.longhand", "2026-12-20T14:06:00.000Z"),
      file("later", "All books.longhand", "2026-12-20T19:35:00.000Z"),
      file("right", "All books.longhand", "2026-12-20T14:05:58.000Z"),
    ];
    expect(fileOf(done, files)?.id).toBe("right");
    expect(fileOf(done, files.slice(0, 1))).toBeUndefined();
  });
});

it("works without Google Drive", () => {
  const html = renderToStaticMarkup(<ToastProvider><BackupSection prefs={DEFAULT_PREFERENCES} save={async () => true} /></ToastProvider>);
  expect(html).toContain("Download everything");
  expect(html).toContain("Restore from a file");
  const button = renderToStaticMarkup(<ToastProvider><DriveButton projectId="p" title="Road" /></ToastProvider>);
  expect(button).toMatch(/<h3[^>]*>Google Drive<\/h3>/);
  expect(button).not.toContain("Save as Word");
});

describe("automatic backup", () => {
  it("offers off and four times, and shows the one that is set", () => {
    const select = (value: DriveStatus["autoHours"]) => renderToStaticMarkup(<AutoBackupSelect value={value} onChange={() => {}} />);
    expect([...select(24).matchAll(/<option[^>]*>([^<]*)/g)].map(([, label]) => label)).toEqual([
      "Off", "Every 6 hours", "Every 12 hours", "Once a day", "Once a week",
    ]);
    expect(select(24)).toMatch(/<option value="24" selected="">/);
    expect(select(null)).toMatch(/<option value="" selected="">/);
  });

  it("sends the choice, and says what went wrong with it", async () => {
    const fetch = vi.fn(async () => Response.json({ ...status, autoHours: 24 }));
    vi.stubGlobal("fetch", fetch);
    expect((await setAutoBackup(24)).autoHours).toBe(24);
    expect(fetch).toHaveBeenCalledWith("/api/drive", expect.objectContaining({ method: "PATCH", body: '{"autoHours":24}' }));
    vi.stubGlobal("fetch", async () => Response.json({ error: { code: "conflict", message: "Not set up yet." } }, { status: 409 }));
    await expect(setAutoBackup(null)).rejects.toThrow("Automatic backup was not changed. Not set up yet.");
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    await expect(setAutoBackup(null)).rejects.toThrow("Automatic backup was not changed. Longhand can't reach the server.");
  });

  it("suggests once a day for a first connection only, and keeps what was chosen before, also off", () => {
    expect(firstAutoHours(null, status)).toBe(24);
    expect(firstAutoHours({ ...status, checkedAt: null }, status)).toBe(24);
    expect(firstAutoHours(status, status)).toBeNull();
    expect(firstAutoHours({ ...status, autoHours: 168 }, { ...status, autoHours: 168 })).toBe(168);
  });

  it("says when the next one comes", () => {
    const now = new Date(2026, 11, 21, 12, 0);
    const text = (next: Date | null, lastBackupAt: string | null = null) =>
      nextBackupText({ ...status, lastBackupAt, nextBackupAt: next && next.toISOString() }, now);
    expect(text(null)).toBeNull();
    expect(text(new Date(2026, 11, 21, 11, 0))).toBe("Due now, it starts within a few minutes.");
    expect(text(new Date(2026, 11, 21, 11, 0), "2026-12-20T14:05:00.000Z")).toContain("if anything has changed");
    expect(text(new Date(2026, 11, 22, 14, 0))).toMatch(/^Next one around .*00/);
    // The same weekday a week on needs its date.
    expect(text(new Date(2026, 11, 28, 14, 0))).toContain("28");
  });
});

describe("setting it up", () => {
  const dialog = (mode: SetupMode) =>
    renderToStaticMarkup(<ConnectDriveDialog open mode={mode} status={status} onClose={() => {}} onConnected={() => {}} />);

  it("starts empty for another account, and says what happens to the present one", () => {
    const html = dialog("account");
    expect(html).toContain("Use another Google account");
    expect(html).toMatch(/<input[^>]*type="url"[^>]*value=""/);
    expect(html).not.toContain("old-folder");
    expect(html).toContain("Your present connection keeps working until the new one does.");
    expect(dialog("change")).toContain("old-folder");
  });

  it("goes straight to the script when that has to be deployed again", () => {
    const html = dialog("script");
    expect(html).toContain("Step 2 of 3");
    expect(html).toMatch(/<details open=""><summary[^>]*>I already have this script/);
    expect(dialog("connect")).toContain("Step 1 of 3");
  });

  it("keeps what was typed when it is opened again, but nothing of an account that was left", () => {
    const first = openSetup({ key: 0, mode: "connect", open: false, stale: true }, "connect");
    const again = (now: Setup, mode: SetupMode) => openSetup({ ...now, open: false }, mode).key;
    expect(first).toEqual({ key: 1, mode: "connect", open: true, stale: false });
    expect(again(first, "connect")).toBe(first.key);
    expect(again(first, "account")).not.toBe(first.key);
    expect(again({ ...first, stale: true }, "connect")).not.toBe(first.key);
  });
});

it("reminds of a download after a month, and stays quiet when the browser keeps nothing", () => {
  const now = new Date("2026-12-21T12:00:00.000Z");
  expect(downloadIsOld(null, now)).toBe(true);
  expect(downloadIsOld("2026-11-20T12:00:00.000Z", now)).toBe(true);
  expect(downloadIsOld("2026-11-22T12:00:00.000Z", now)).toBe(false);
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
  expect(lastDownload()).toBeUndefined();
});

it("knows a ready folder, a shared folder and the writer's own time", () => {
  expect(isConnected(status)).toBe(true);
  expect(isConnected({ ...status, checkedAt: null })).toBe(false);
  expect(isConnected(null)).toBe(false);
  expect(["ANYONE", "ANYONE_WITH_LINK", "DOMAIN_WITH_LINK", "PRIVATE", "UNKNOWN"].map(isShared)).toEqual([true, true, true, false, false]);
  expect(fileTime(new Date(2026, 11, 2, 4, 5))).toBe("2026-12-02 04.05");
});

it("says who can open the folder, or that it could not check", () => {
  const note = (sharing: string) => renderToStaticMarkup(<SharingNote sharing={sharing} />);
  expect(note("ANYONE_WITH_LINK")).toContain("can read your unpublished book");
  expect(note("UNKNOWN")).toContain("could not check who can see this folder");
  expect(note("PRIVATE")).toBe("");
});

it("tells an import on the server from a file to read here", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ importId: "i" }));
  expect(await openDriveFile({ id: "a", name: "a.longhand" })).toEqual({ importId: "i" });
  vi.stubGlobal("fetch", async () => new Response("# Hi", { headers: { "Content-Type": "application/octet-stream" } }));
  const got = await openDriveFile({ id: "a", name: "Notes.md" });
  expect("file" in got && [got.file.name, await got.file.text()]).toEqual(["Notes.md", "# Hi"]);
});
