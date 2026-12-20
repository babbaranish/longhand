import { z } from "zod";
import { day, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { restoreVersion } from "@/server/services/versions";

const restoreRequest = z.strictObject({ day });

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const versionId = parse(uuid, params.id);
  const body = await readJson(request, restoreRequest);
  await restoreVersion(userId, versionId, body.day);
});
