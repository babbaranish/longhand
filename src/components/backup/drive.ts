import { browserStorage, hasCopies } from "@/components/details/draft-copies";
import { api, ApiError } from "@/lib/api";
import { hasUnsavedEntries } from "@/lib/entry-draft";
import { hasUnsavedLocalText, syncLeftovers } from "@/lib/manuscript/local";
import type { ApiErrorBody, DriveStatus, ExportFormat, Transfer, TransferKind } from "@/lib/types";
import type { DriveCheck } from "@/server/services/drive";

export type { DriveCheck };

export const getDrive = () => api<DriveStatus | null>("/api/drive");
export const isConnected = (status: DriveStatus | null): status is DriveStatus =>
  Boolean(status?.scriptUrl && status.checkedAt);

/** Google's words for a folder that more people than its owner can open. */
export const isShared = (sharing: string) => sharing.startsWith("ANYONE") || sharing.startsWith("DOMAIN");

export interface SendRequest {
  kind: TransferKind;
  projectId: string | null;
  format?: ExportFormat;
}

const two = (value: number) => String(value).padStart(2, "0");
/** The writer's own time for the file's name. A colon is not allowed in file names everywhere. */
export const fileTime = (now = new Date()) =>
  `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;

export const sendToDrive = (request: SendRequest) =>
  api<Transfer>("/api/drive/transfers", { body: { ...request, time: fileTime() } });

/**
 * Sends writing that waits in this browser, since a backup is made from what the server has. Returns a sentence for
 * the writer when something is still only here.
 */
export async function sendWaiting(): Promise<string | null> {
  await syncLeftovers();
  const waiting = hasUnsavedEntries() || hasCopies(browserStorage()) || (await hasUnsavedLocalText().catch(() => true));
  return waiting
    ? "Some changes are still only in this browser, so they are not in this copy. Open the book, wait until it says saved, then make another copy."
    : null;
}

/** Like api(), for answers that are files. */
export async function request(path: string, method: "GET" | "POST" = "GET"): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { method, cache: "no-store" });
  } catch {
    throw new ApiError("offline", "Longhand can't reach the server. Try again when it's back.");
  }
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
  throw new ApiError(body?.error?.code ?? "server", body?.error?.message ?? "Something went wrong. Try again.");
}

/** Saves a file the server makes and returns its name. */
export async function download(path: string, fallback: string): Promise<string> {
  const response = await request(path);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(response) ?? fallback;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}

function fileName(response: Response): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  try {
    return encoded ? decodeURIComponent(encoded) : null;
  } catch {
    return null;
  }
}

/** What the import dialog starts with: a Longhand file that is on the server already, or a file to read here. */
export async function openDriveFile(file: { id: string; name: string }): Promise<{ importId: string } | { file: File }> {
  const response = await request(`/api/drive/files/${file.id}/import`, "POST");
  if (response.headers.get("Content-Type")?.includes("json")) return (await response.json()) as { importId: string };
  return { file: new File([await response.blob()], file.name) };
}

export function readableSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / 1024 / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export const readableDate = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** "Saved" is said only after Google's checksum matched, which is when the server calls a transfer done. */
export function transferText({ status, bytesTotal, bytesDone, error }: Transfer): string {
  if (status === "done") return "Saved in Google Drive";
  if (status === "failed") return `Not saved. ${error ?? "Try again."}`;
  if (bytesTotal === null) return "Getting it ready";
  if (bytesDone >= bytesTotal) return "Checking that it arrived whole";
  return "Sending";
}
