import { z } from "zod";
import { day, goalCreate, uuid } from "@/lib/validation";
import { parse, readJson, withUser } from "@/server/http";
import { createGoal, listGoals } from "@/server/services/goals";

const listQuery = z.strictObject({ projectId: uuid.optional() });

export const GET = withUser(async ({ userId, request }) => {
  const query = parse(listQuery, Object.fromEntries(new URL(request.url).searchParams));
  return listGoals(userId, query.projectId ?? null);
});

const changeQuery = z.strictObject({ today: day.optional() });

export const POST = withUser(async ({ userId, request }) => {
  const { today } = parse(changeQuery, Object.fromEntries(new URL(request.url).searchParams));
  return createGoal(userId, await readJson(request, goalCreate), today);
});
