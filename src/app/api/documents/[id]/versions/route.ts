import { uuid, versionCreate } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { createVersion, listVersions } from "@/server/services/versions";

export const GET = withUser<{ id: string }>(({ userId, params }) => listVersions(userId, parse(uuid, params.id)));

export const POST = withUser<{ id: string }>(async ({ userId, request, params }) => {
  const documentId = parse(uuid, params.id);
  const { name } = await readJson(request, versionCreate);
  return createVersion(userId, documentId, name);
});
