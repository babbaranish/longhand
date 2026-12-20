import { z } from "zod";
import { uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { confirmImport } from "@/server/services/imports";

const body = z.strictObject({
  books: z.array(z.strictObject({ sourceId: uuid, mode: z.enum(["copy", "replace", "skip"]) })).max(2_000),
  looseEntries: z.boolean(),
});

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) =>
  confirmImport(userId, parse(uuid, params.id), await readJson(request, body)),
);
