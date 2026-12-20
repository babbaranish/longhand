import { withUser } from "@/server/http";
import { downloadBackup } from "@/server/portable/download";

export const GET = withUser(({ userId, request }) => downloadBackup(request, userId, null));
