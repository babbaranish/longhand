import { z } from "zod";
import { parse, readJson, withUser } from "@/server/http";
import { createEntry, ENTRY_BYTES, listDeletedEntries, listEntries } from "@/server/services/entries";
import { ENTRY_KINDS } from "@/lib/types";
import { entryCreate, uuid } from "@/lib/validation";

const listQuery = z.strictObject({
  projectId: uuid.optional(),
  kind: z.enum(ENTRY_KINDS).optional(),
  deleted: z.literal("1").optional(),
});

/** Without projectId this returns the notes that are not tied to a book. `deleted=1` lists the deleted ones. */
export const GET = withUser(async ({ userId, request }) => {
  const query = parse(listQuery, Object.fromEntries(new URL(request.url).searchParams));
  const list = query.deleted ? listDeletedEntries : listEntries;
  return list(userId, query.projectId ?? null, query.kind);
});

export const POST = withUser(async ({ userId, request }) =>
  createEntry(userId, await readJson(request, entryCreate, ENTRY_BYTES)),
);
