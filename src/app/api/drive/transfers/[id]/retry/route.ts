import { uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { retryTransfer, transferRetry } from "@/server/services/drive";

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) =>
  retryTransfer(userId, parse(uuid, params.id), (await readJson(request, transferRetry)).time),
);
