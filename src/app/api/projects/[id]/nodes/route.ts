import { nodeCreate, uuid } from "@/lib/validation";
import { AppError } from "@/server/errors";
import { parse, readJson, withUser } from "@/server/http";
import { createNode, getTree, listDeletedNodes } from "@/server/services/nodes";

export const GET = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const projectId = parse(uuid, params.id);
  const deleted = new URL(request.url).searchParams.get("deleted") === "1";
  return deleted ? listDeletedNodes(userId, projectId) : getTree(userId, projectId);
});

export const POST = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const projectId = parse(uuid, params.id);
  const input = await readJson(request, nodeCreate);
  if (input.projectId !== projectId) throw new AppError("invalid", "projectId: must match the book in the address");
  return createNode(userId, input);
});
