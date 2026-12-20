import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import type { Transfer } from "@/lib/types";

vi.mock("@/components/backup/ImportDialog", () => ({ ImportDialog: () => null }));

import { BackupSection } from "@/components/backup/BackupSection";
import { fileTime, isConnected, isShared, openDriveFile, transferText } from "@/components/backup/drive";
import { DriveButton } from "@/components/backup/DriveButton";
import { SharingNote } from "@/components/backup/SharingNote";
import { TransferRow } from "@/components/backup/TransferRow";

const transfer: Transfer = {
  id: "t", projectId: null, kind: "backup", status: "running", fileName: "All books.longhand", bytesTotal: null,
  bytesDone: 0, error: null, createdAt: "2026-12-20T14:05:00.000Z", finishedAt: null,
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
});

it("works without Google Drive", () => {
  const html = renderToStaticMarkup(<ToastProvider><BackupSection /></ToastProvider>);
  expect(html).toContain("Download everything");
  expect(html).toContain("Import a Longhand file");
  expect(renderToStaticMarkup(<ToastProvider><DriveButton projectId="p" title="Road" /></ToastProvider>)).toContain("Back up this book");
});

it("knows a ready folder, a shared folder and the writer's own time", () => {
  const status = { folderId: "f", scriptUrl: "s", checkedAt: "2026-12-20T14:05:00.000Z", lastBackupAt: null };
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
