import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/server/db";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/types";

const { preferences } = schema;

/** Saved settings over the defaults. Shortcuts merge key by key, so one saved key keeps the rest. */
export function withDefaults(saved: Partial<Preferences>): Preferences {
  return {
    ...DEFAULT_PREFERENCES,
    ...saved,
    shortcuts: { ...DEFAULT_PREFERENCES.shortcuts, ...saved.shortcuts },
  };
}

export async function getPreferences(userId: string): Promise<Preferences> {
  const [row] = await db()
    .select({ data: preferences.data })
    .from(preferences)
    .where(eq(preferences.userId, userId))
    .limit(1);
  return withDefaults(row?.data ?? {});
}

/**
 * Merges the patch into the saved settings in one statement, so two open windows that change
 * different settings do not overwrite each other.
 */
export async function updatePreferences(userId: string, patch: Partial<Preferences>): Promise<Preferences> {
  const data: Partial<Preferences> = {
    ...patch,
    dictionary: patch.dictionary && [...new Set(patch.dictionary)],
    ignoredRules: patch.ignoredRules && [...new Set(patch.ignoredRules)],
  };
  const [row] = await db()
    .insert(preferences)
    .values({ userId, data })
    .onConflictDoUpdate({
      target: preferences.userId,
      set: {
        data: sql`(${preferences.data} || excluded.data) || jsonb_build_object('shortcuts', coalesce(${preferences.data}->'shortcuts', '{}'::jsonb) || coalesce(excluded.data->'shortcuts', '{}'::jsonb))`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ data: preferences.data });
  return withDefaults(row.data);
}
