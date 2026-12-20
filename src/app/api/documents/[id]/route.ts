import { uuid } from "@/lib/validation";
import { parse, withUser } from "@/server/http";
import { getDocument } from "@/server/services/documents";

export const GET = withUser<{ id: string }>(({ userId, params }) => getDocument(userId, parse(uuid, params.id)));
