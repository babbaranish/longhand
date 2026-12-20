import { api, ApiError } from "@/lib/api";
import { IMPORT_PART_BYTES, MAX_FILE_BYTES } from "@/lib/import-limits";

/** Smaller than the most a part may be, so that progress shows on a slow connection. */
const PART_BYTES = IMPORT_PART_BYTES / 4;
const WAITS = [1_000, 2_000, 4_000, 8_000];

/** How far an upload got. Hand the same one back to go on after a failure. */
export interface Upload {
  id: string | null;
  received: number;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/** Sends a Longhand file in parts. After a dropped connection it goes on from what the server says it has. */
export async function uploadBackup(file: File, upload: Upload, signal: AbortSignal, onProgress: (received: number) => void): Promise<string> {
  if (file.size === 0) throw new Error("This file is empty.");
  if (file.size > MAX_FILE_BYTES) throw new Error(`This file is larger than the ${MAX_FILE_BYTES / 1024 / 1024} MB limit.`);

  let failures = 0;
  while (upload.id === null || upload.received < file.size) {
    signal.throwIfAborted();
    try {
      if (upload.id === null) {
        upload.received = 0;
        upload.id = (await api<{ id: string }>("/api/imports", { body: { bytes: file.size }, signal })).id;
      }
      const part = file.slice(upload.received, upload.received + PART_BYTES);
      const { received } = await api<{ received: number }>(`/api/imports/${upload.id}?offset=${upload.received}`, { method: "PUT", body: part, signal });
      // The server answers with what it has when a part starts in the wrong place, so going round again puts that right.
      if (received > upload.received) failures = 0;
      else if (++failures > WAITS.length) throw new ApiError("invalid", "The upload stopped moving. Try again.");
      upload.received = received;
      onProgress(received);
    } catch (error) {
      signal.throwIfAborted();
      const code = error instanceof ApiError ? error.code : null;
      if (code === "not_found") upload.id = null;
      else if (code !== "offline" && code !== "server") throw error;
      if (failures >= WAITS.length) {
        throw new Error(upload.received > 0 ? "The connection dropped. What has arrived is kept, so trying again goes on from there." : "Longhand can't be reached. Check that it is running, then try again.");
      }
      await wait(WAITS[failures++], signal);
    }
  }
  return upload.id;
}

/** Clears an upload away. The server also does this by itself later, so a failure does not matter. */
export const discardUpload = (id: string) => void api(`/api/imports/${id}`, { method: "DELETE", keepalive: true }).catch(() => {});
