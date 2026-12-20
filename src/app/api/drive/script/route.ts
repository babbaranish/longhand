import { AppError } from "@/server/errors";
import { withUser } from "@/server/http";
import { getDriveScript } from "@/server/services/drive";

export const GET = withUser(async ({ userId, request }) => {
  // withUser only checks the origin of writes. This read makes a new password, so other sites may not trigger it either.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") throw new AppError("forbidden", "This request did not come from Longhand.");
  return { script: await getDriveScript(userId) };
});
