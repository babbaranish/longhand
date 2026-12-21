import { replaceRequest, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { undoReplaceInProject } from "@/server/services/search";

/** Takes the same body as the replace itself, with the chapters that it changed. */
export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const projectId = parse(uuid, params.id);
  const input = await readJson(request, replaceRequest);
  return undoReplaceInProject(userId, projectId, input);
});
