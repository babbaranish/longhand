import { z } from "zod";
import { IMPORT_PART_BYTES } from "@/lib/import-limits";
import { uuid } from "@/lib/validation";
import { parse, readBytes, withUser } from "@/server/http";
import { cancelImport, receivePart } from "@/server/services/imports";

const query = z.object({ offset: z.coerce.number().int().min(0) });

/** The raw part is the body. The answer says how much has arrived: the next part starts there. */
export const PUT = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const id = parse(uuid, params.id);
  const { offset } = parse(query, { offset: new URL(request.url).searchParams.get("offset") });
  return receivePart(userId, id, offset, await readBytes(request, IMPORT_PART_BYTES));
});

export const DELETE = withUser<{ id: string }>(({ userId, params }) => cancelImport(userId, parse(uuid, params.id)));
