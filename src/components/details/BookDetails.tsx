"use client";
import { useState } from "react";
import { DriveButton } from "@/components/backup/DriveButton";
import type { TreeNode, Project } from "@/lib/types";
import { PageFrame, Section, type SectionLink } from "@/components/settings/PageFrame";
import { SaveStatus } from "@/components/ui";
import { AboutFields, ClothField, PlanFields } from "./BookFields";
import { CoverField } from "./CoverField";
import { DeletedChapters } from "./DeletedChapters";
import { newest } from "./details-saved";
import { ExportRows } from "./ExportRows";
import { PrintedPages } from "./PrintedPages";
import { useProjectDraft } from "./useProjectDraft";

const SECTIONS: SectionLink[] = [
  { id: "about", label: "About the book" },
  { id: "plan", label: "Type and progress" },
  { id: "cover", label: "Cover" },
  { id: "printed-pages", label: "Printed pages" },
  { id: "export", label: "Export and backup" },
  { id: "deleted-chapters", label: "Deleted chapters" },
];

export function BookDetails({ project: loaded, deleted }: { project: Project; deleted: TreeNode[] }) {
  const [project] = useState(() => newest(loaded));
  const form = useProjectDraft(project);

  return (
    <PageFrame
      backHref={`/projects/${project.id}`}
      backLabel="Back to the book"
      title={`Details for ${form.draft.title.trim() || "Untitled"}`}
      sections={SECTIONS}
      status={<SaveStatus info={form.save} />}
    >
      <Section id="about" title="About the book">
        <AboutFields form={form} />
      </Section>
      <Section id="plan" title="Type and progress">
        <PlanFields form={form} />
      </Section>
      <Section id="cover" title="Cover">
        <ClothField form={form} />
        <CoverField projectId={project.id} form={form} />
      </Section>
      <Section id="printed-pages" title="Printed pages">
        <PrintedPages form={form} />
      </Section>
      <Section id="export" title="Export and backup">
        <ExportRows projectId={project.id} />
        <DriveButton projectId={project.id} title={form.draft.title} />
      </Section>
      <Section id="deleted-chapters" title="Deleted chapters">
        <DeletedChapters projectId={project.id} initial={deleted} />
      </Section>
    </PageFrame>
  );
}
