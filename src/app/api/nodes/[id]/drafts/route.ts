import { draftCreate, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { createDraft, listDrafts } from "@/server/services/drafts";

export const GET = withUser<{ id: string }>(({ userId, request, params }) => {
  const deleted = new URL(request.url).searchParams.get("deleted") === "1";
  return listDrafts(userId, parse(uuid, params.id), deleted);
});

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const nodeId = parse(uuid, params.id);
  return createDraft(userId, nodeId, await readJson(request, draftCreate));
});
