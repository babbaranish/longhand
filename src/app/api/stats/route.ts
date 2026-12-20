import { z } from "zod";
import { parse, withUser } from "@/server/http";
import { getStats } from "@/server/services/stats";
import { day, uuid } from "@/lib/validation";

const statsQuery = z.strictObject({ today: day, projectId: uuid.optional() });

export const GET = withUser(async ({ userId, request }) => {
  const query = parse(statsQuery, Object.fromEntries(new URL(request.url).searchParams));
  return getStats(userId, { projectId: query.projectId ?? null, today: query.today });
});
