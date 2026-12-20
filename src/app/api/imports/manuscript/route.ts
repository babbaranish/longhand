import { MAX_MANUSCRIPT_BYTES } from "@/lib/import-limits";
import { readBytes, withUser } from "@/server/http";
import { importManuscript } from "@/server/services/imports";

export const POST = withUser(async ({ userId, request }) => importManuscript(userId, await readBytes(request, MAX_MANUSCRIPT_BYTES)));
