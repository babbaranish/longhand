import { withUser, readBytes, parse } from "@/server/http";
import { uuid } from "@/lib/validation";
import { createAsset } from "@/server/services/assets";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

/** The raw image is the body. Any filename or content type the client sends is ignored. */
export const POST = withUser(async ({ userId, request }) => {
  const raw = new URL(request.url).searchParams.get("projectId");
  const projectId = raw ? parse(uuid, raw) : null;
  const bytes = await readBytes(request, MAX_IMAGE_BYTES);
  return createAsset(userId, { projectId, bytes });
});
