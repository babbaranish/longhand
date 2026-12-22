import { z } from "zod";
import { EXPORT_FORMATS } from "@/lib/types";
import { uuid } from "@/lib/validation";
import { AppError } from "@/server/errors";
import { EXPORT_FILES } from "@/server/export/files";
import { loadBook } from "@/server/export/model";
import { noStore, parse, withUser } from "@/server/http";
import { attachment } from "./filename";

const query = z.object({ format: z.enum(EXPORT_FORMATS) });

export const GET = withUser<{ id: string }>(async ({ userId, request, params }) => {
  // withUser only checks the origin of writes. This read starts Chrome, so other sites may not trigger it either.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AppError("forbidden", "This request did not come from Longhand.");
  }
  const { format } = parse(query, { format: new URL(request.url).searchParams.get("format") });
  const book = await loadBook(userId, parse(uuid, params.id));
  const { mime, make } = EXPORT_FILES[format];
  const file = await make(book);
  return new Response(typeof file === "string" ? file : new Uint8Array(file), {
    headers: { ...noStore, "Content-Type": mime, "Content-Disposition": attachment(book.project.title, format) },
  });
});
