import { replaceRequest, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { replaceInProject } from "@/server/services/search";

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const projectId = parse(uuid, params.id);
  const input = await readJson(request, replaceRequest);
  return replaceInProject(userId, projectId, input);
});
