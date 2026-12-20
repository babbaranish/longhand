import { projectCreate } from "@/lib/validation";
import { readJson, withUser } from "@/server/http";
import { AppError } from "@/server/errors";
import { createProject, listProjects, PROJECT_VIEWS } from "@/server/services/projects";

export const GET = withUser(async ({ userId, request }) => {
  const raw = new URL(request.url).searchParams.get("view") ?? "active";
  const view = PROJECT_VIEWS.find((v) => v === raw);
  if (!view) throw new AppError("invalid", "view: use active, archived, deleted or all");
  return listProjects(userId, { view });
});

export const POST = withUser(async ({ userId, request }) => {
  return createProject(userId, await readJson(request, projectCreate));
});
