import { fromBase64, toBase64 } from "@/lib/base64";
import type { SyncResponse } from "@/lib/types";
import { MAX_UPDATE_BYTES, syncRequest, uuid } from "@/lib/validation";
import { AppError } from "@/server/errors";
import { parse, readJson, withUser } from "@/server/http";
import { syncDocument } from "@/server/services/documents";

/** Base64 is a third larger than the bytes. The extra megabyte holds the state vector and the JSON around it. */
const MAX_BODY_BYTES = Math.ceil((MAX_UPDATE_BYTES * 4) / 3) + 1024 * 1024;

function decode(text: string): Uint8Array {
  try {
    return fromBase64(text);
  } catch {
    throw new AppError("invalid", "The request could not be read.");
  }
}

export const POST = withUser<{ id: string }>(async ({ userId, request, params }): Promise<SyncResponse> => {
  const documentId = parse(uuid, params.id);
  const { update, stateVector, day } = await readJson(request, syncRequest, MAX_BODY_BYTES);
  const result = await syncDocument(userId, documentId, { update: decode(update), stateVector: decode(stateVector), day });
  return { ...result, update: toBase64(result.update) };
});
