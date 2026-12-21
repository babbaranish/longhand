import { nodeUpdate, uuid } from "@/lib/validation";
import { parse, readJson, utcOffset, withUser } from "@/server/http";
import { updateNode } from "@/server/services/nodes";

export const PATCH = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const id = parse(uuid, params.id);
  return updateNode(userId, id, await readJson(request, nodeUpdate), utcOffset(request));
});
