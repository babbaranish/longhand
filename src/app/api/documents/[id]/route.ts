import { draftUpdate, uuid } from "@/lib/validation";
import { parse, readJson, utcOffset, withUser } from "@/server/http";
import { getDocument } from "@/server/services/documents";
import { updateDraft } from "@/server/services/drafts";

export const GET = withUser<{ id: string }>(({ userId, params }) => getDocument(userId, parse(uuid, params.id)));

export const PATCH = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const documentId = parse(uuid, params.id);
  return updateDraft(userId, documentId, await readJson(request, draftUpdate), utcOffset(request));
});
