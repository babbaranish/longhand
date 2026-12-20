import { uuid } from "@/lib/validation";
import { parse, withUser } from "@/server/http";
import { getVersionText } from "@/server/services/versions";

export const GET = withUser<{ id: string }>(({ userId, params }) => getVersionText(userId, parse(uuid, params.id)));
