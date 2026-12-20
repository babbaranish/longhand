import "server-only";
import { open, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { attachment } from "@/app/api/projects/[id]/export/filename";
import { AppError } from "@/server/errors";
import { noStore } from "@/server/http";
import { buildBackup } from "./write";

export async function downloadBackup(request: Request, userId: string, projectId: string | null): Promise<Response> {
  // withUser only checks the origin of writes. This read is a lot of work, so other sites may not trigger it either.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AppError("forbidden", "This request did not come from Longhand.");
  }
  const { name, path, bytes } = await buildBackup(userId, { projectId });
  const file = await open(path);
  // An open file can still be read after it is deleted, so nothing stays behind however the download ends.
  await rm(path, { force: true });
  return new Response(Readable.toWeb(file.createReadStream()) as ReadableStream, {
    headers: {
      ...noStore,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes),
      "Content-Disposition": attachment(name.replace(/\.longhand$/, ""), "longhand"),
    },
  });
}
