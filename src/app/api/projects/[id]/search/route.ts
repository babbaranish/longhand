import { searchRequest, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { searchProject } from "@/server/services/search";

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const projectId = parse(uuid, params.id);
  const options = await readJson(request, searchRequest);
  return searchProject(userId, projectId, options);
});
