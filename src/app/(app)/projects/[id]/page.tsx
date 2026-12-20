import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Workspace } from "@/components/workspace/Workspace";
import { uuid } from "@/lib/validation";
import { AppError } from "@/server/errors";
import { getPreferences } from "@/server/services/preferences";
import { getTree } from "@/server/services/nodes";
import { getProject, touchProject } from "@/server/services/projects";
import { requireUserId } from "@/server/session";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ node?: string | string[] }>;
}

/** Read once for both the tab's title and the page. */
const findProject = cache(async (id: string) => {
  if (!uuid.safeParse(id).success) notFound();
  const userId = await requireUserId();
  try {
    return await getProject(userId, id);
  } catch (error) {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await findProject((await params).id)).title };
}

export default async function WorkspacePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { node } = await searchParams;
  const project = await findProject(id);
  const userId = await requireUserId();
  const [tree, preferences] = await Promise.all([
    getTree(userId, id),
    getPreferences(userId),
    // Only puts the book in order on the shelf. Not worth keeping the writer from the text.
    touchProject(userId, id).catch(() => {}),
  ]);
  return (
    <Workspace key={id} project={project} tree={tree} preferences={preferences} asked={typeof node === "string" ? node : null} />
  );
}
