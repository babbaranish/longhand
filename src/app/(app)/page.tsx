import type { Metadata } from "next";
import { progressSentence } from "@/components/shelf/format";
import type { ShelfView } from "@/components/shelf/BookDetails";
import { Shelf } from "@/components/shelf/Shelf";
import { localDay } from "@/lib/words";
import { getPreferences } from "@/server/services/preferences";
import { listProjects } from "@/server/services/projects";
import { getStats } from "@/server/services/stats";
import { requireUserId } from "@/server/session";

async function askedView({ searchParams }: PageProps<"/">): Promise<ShelfView> {
  const { view } = await searchParams;
  return view === "archived" || view === "deleted" ? view : "active";
}

export async function generateMetadata(props: PageProps<"/">): Promise<Metadata> {
  const view = await askedView(props);
  return view === "active" ? {} : { title: view === "archived" ? "Archived books" : "Deleted books" };
}

export default async function ShelfPage(props: PageProps<"/">) {
  const userId = await requireUserId();
  const view = await askedView(props);
  const [projects, stats, preferences] = await Promise.all([
    listProjects(userId, { view }),
    // The server is this Mac, so its day is the writer's day.
    getStats(userId, { projectId: null, today: localDay() }),
    getPreferences(userId),
  ]);
  return <Shelf projects={projects} view={view} progress={progressSentence(stats, preferences.dailyGoal)} />;
}
