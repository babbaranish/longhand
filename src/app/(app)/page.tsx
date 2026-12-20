import { progressSentence } from "@/components/shelf/format";
import { Library } from "@/components/shelf/Library";
import { localDay } from "@/lib/words";
import { getPreferences } from "@/server/services/preferences";
import { listProjects } from "@/server/services/projects";
import { getStats } from "@/server/services/stats";
import { requireUserId } from "@/server/session";

export default async function LibraryPage() {
  const userId = await requireUserId();
  const [projects, stats, preferences] = await Promise.all([
    listProjects(userId, { view: "all" }),
    // The server is this Mac, so its day is the writer's day.
    getStats(userId, { projectId: null, today: localDay() }),
    getPreferences(userId),
  ]);
  const goal = preferences.dailyGoalPaused ? 0 : preferences.dailyGoal;
  return <Library projects={projects} progress={progressSentence(stats, goal)} />;
}
