import { cookies } from "next/headers";
import { readJson, withUser } from "@/server/http";
import { env } from "@/server/env";
import { getPreferences, updatePreferences } from "@/server/services/preferences";
import { preferencesUpdate } from "@/lib/validation";

export const GET = withUser(({ userId }) => getPreferences(userId));

export const PATCH = withUser(async ({ userId, request }) => {
  const patch = await readJson(request, preferencesUpdate);
  const saved = await updatePreferences(userId, patch);
  // The theme cookie lets the server render the right theme on first paint.
  if (patch.theme) {
    (await cookies()).set("theme", patch.theme, {
      path: "/",
      sameSite: "strict",
      maxAge: 60 * 60 * 24 * 365,
      secure: env().APP_ORIGIN.startsWith("https://"),
    });
  }
  return saved;
});
