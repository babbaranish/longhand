import { uuid } from "@/lib/validation";
import { parse, withUser } from "@/server/http";
import { downloadBackup } from "@/server/portable/download";

export const GET = withUser<{ id: string }>(({ userId, request, params }) => downloadBackup(request, userId, parse(uuid, params.id)));
