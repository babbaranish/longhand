import "server-only";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { lastDays, streak, weekStart } from "@/lib/streak";
import type { WritingStats } from "@/lib/types";

/** How far back the streak can reach. Older days are never read. */
const HISTORY_DAYS = 800;

/** Writing stats for one user, or for one book. `today` is the writer's local date, YYYY-MM-DD. */
export async function getStats(
  userId: string,
  { projectId, today }: { projectId: string | null; today: string },
): Promise<WritingStats> {
  const days = schema.writingDays;
  const rows = await db()
    .select({ day: days.day, words: sql<number>`sum(${days.wordsAdded})::int` })
    .from(days)
    .where(
      and(
        eq(days.userId, userId),
        gte(days.day, lastDays(today, HISTORY_DAYS)[0]),
        lte(days.day, today),
        projectId ? eq(days.projectId, projectId) : undefined,
      ),
    )
    .groupBy(days.day);

  // Words are only ever added, so a day never goes negative when text is deleted.
  const words = new Map(rows.map((row) => [row.day, row.words]));
  const monday = weekStart(today);
  let week = 0;
  for (const [day, count] of words) if (day >= monday && day <= today) week += count;

  return {
    today: words.get(today) ?? 0,
    week,
    streak: streak(words, today),
    days: lastDays(today, 14).map((day) => ({ day, words: words.get(day) ?? 0 })),
  };
}
