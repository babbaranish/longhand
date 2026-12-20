import { nodeMove, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { moveNode } from "@/server/services/nodes";

export const POST = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const id = parse(uuid, params.id);
  return moveNode(userId, id, await readJson(request, nodeMove));
});
