import "server-only";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { lastDays, monthStart, streak, weekStart } from "@/lib/streak";
import type { WritingStats } from "@/lib/types";

/** How far back the streak can reach. Older days are never read. */
const HISTORY_DAYS = 800;

/**
 * Words written on one day in one book: what was added less what was taken away again. Cutting old text can take away more
 * than was added.
 */
export const dayWords = sql<number>`greatest(${schema.writingDays.wordsAdded} - ${schema.writingDays.wordsRemoved}, 0)`;

/** Writing stats for one user, or for one book. `today` is the writer's local date, YYYY-MM-DD. */
export async function getStats(
  userId: string,
  { projectId, today, days: shown = 14 }: { projectId: string | null; today: string; days?: number },
): Promise<WritingStats> {
  const days = schema.writingDays;
  const rows = await db()
    .select({ day: days.day, words: sql<number>`sum(${dayWords})::int`, added: sql<number>`sum(${days.wordsAdded})::int` })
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

  const words = new Map(rows.map((row) => [row.day, row.words]));
  // A past day was written on, whatever was deleted later that day. Today has to have words left.
  const written = new Map(rows.map((row) => [row.day, row.day === today ? row.words : row.added]));
  const since = (first: string) => rows.reduce((sum, row) => (row.day >= first ? sum + row.words : sum), 0);

  return {
    today: words.get(today) ?? 0,
    week: since(weekStart(today)),
    month: since(monthStart(today)),
    streak: streak(written, today),
    days: lastDays(today, shown).map((day) => ({ day, words: words.get(day) ?? 0 })),
  };
}
