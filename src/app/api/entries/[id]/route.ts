import { parse, readJson, withUser } from "@/server/http";
import { ENTRY_BYTES, updateEntry } from "@/server/services/entries";
import { entryUpdate, uuid } from "@/lib/validation";

export const PATCH = withUser<{ id: string }>(async ({ userId, request, params }) =>
  updateEntry(userId, parse(uuid, params.id), await readJson(request, entryUpdate, ENTRY_BYTES)),
);
