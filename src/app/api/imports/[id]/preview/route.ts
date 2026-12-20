import { uuid } from "@/lib/validation";
import { parse, withUser } from "@/server/http";
import { previewImport } from "@/server/services/imports";

export const POST = withUser<{ id: string }>(({ userId, params }) => previewImport(userId, parse(uuid, params.id)));
