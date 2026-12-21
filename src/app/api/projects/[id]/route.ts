import { projectUpdate, uuid } from "@/lib/validation";
import { parse, readJson, utcOffset, withUser } from "@/server/http";
import { getProject, updateProject } from "@/server/services/projects";

export const GET = withUser<{ id: string }>(async ({ userId, params }) => getProject(userId, parse(uuid, params.id)));

export const PATCH = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const id = parse(uuid, params.id);
  // Room for the longest synopsis twice, the new one and the one it was based on.
  return updateProject(userId, id, await readJson(request, projectUpdate, 512 * 1024), utcOffset(request));
});
