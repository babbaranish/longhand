import { z } from "zod";
import { day, goalUpdate, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { updateGoal } from "@/server/services/goals";

const changeQuery = z.strictObject({ today: day.optional() });

export const PATCH = withUser<{ id: string }>(async ({ userId, params, request }) => {
  const id = parse(uuid, params.id);
  const { today } = parse(changeQuery, Object.fromEntries(new URL(request.url).searchParams));
  return updateGoal(userId, id, await readJson(request, goalUpdate), today);
});
