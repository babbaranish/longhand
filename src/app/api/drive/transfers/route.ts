import { readJson, withUser } from "@/server/http";
import { listTransfers, startTransfer, transferCreate } from "@/server/services/drive";

export const GET = withUser(({ userId }) => listTransfers(userId));

export const POST = withUser(async ({ userId, request }) => startTransfer(userId, await readJson(request, transferCreate)));
