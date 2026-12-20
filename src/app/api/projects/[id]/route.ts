import { projectUpdate, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { updateProject } from "@/server/services/projects";

export const PATCH = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const id = parse(uuid, params.id);
  return updateProject(userId, id, await readJson(request, projectUpdate));
});
