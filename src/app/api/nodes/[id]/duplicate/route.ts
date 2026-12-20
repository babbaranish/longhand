import { uuid } from "@/lib/validation";
import { parse, withUser } from "@/server/http";
import { duplicateNode } from "@/server/services/nodes";

export const POST = withUser<{ id: string }>(async ({ userId, params }) => {
  const id = parse(uuid, params.id);
  return duplicateNode(userId, id);
});
