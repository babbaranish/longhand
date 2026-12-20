import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookDetails } from "@/components/details/BookDetails";
import { AppError } from "@/server/errors";
import { requireUserId } from "@/server/session";
import { listDeletedNodes } from "@/server/services/nodes";
import { getProject } from "@/server/services/projects";
import { uuid } from "@/lib/validation";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return { title: "Book details" };
  const userId = await requireUserId();
  try {
    const project = await getProject(userId, id);
    return { title: `${project.title || "Untitled"} details` };
  } catch {
    return { title: "Book details" };
  }
}

export default async function BookDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const userId = await requireUserId();
  let project;
  let deleted;
  try {
    [project, deleted] = await Promise.all([getProject(userId, id), listDeletedNodes(userId, id)]);
  } catch (error) {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }
  return <BookDetails project={project} deleted={deleted} />;
}
