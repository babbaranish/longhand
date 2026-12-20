"use client";
import type { TreeNode, Project } from "@/lib/types";
import { PageFrame, Section, type SectionLink } from "@/components/settings/PageFrame";
import { SaveStatus } from "@/components/settings/SaveStatus";
import { BookFields } from "./BookFields";
import { CoverField } from "./CoverField";
import { DeletedChapters } from "./DeletedChapters";
import { ExportRows } from "./ExportRows";
import { PrintedPages } from "./PrintedPages";
import { useProjectDraft } from "./useProjectDraft";

const SECTIONS: SectionLink[] = [
  { id: "details", label: "Details" },
  { id: "cover", label: "Cover" },
  { id: "printed-pages", label: "Printed pages" },
  { id: "export", label: "Export" },
  { id: "deleted-chapters", label: "Deleted chapters" },
];

export function BookDetails({ project, deleted }: { project: Project; deleted: TreeNode[] }) {
  const form = useProjectDraft(project);

  return (
    <PageFrame
      backHref={`/projects/${project.id}`}
      backLabel="Back to the book"
      title={`Details for ${project.title || "Untitled"}`}
      sections={SECTIONS}
    >
      <SaveStatus state={form.save} />
      <Section id="details" title="Details">
        <BookFields form={form} />
      </Section>
      <Section id="cover" title="Cover">
        <CoverField projectId={project.id} form={form} />
      </Section>
      <Section id="printed-pages" title="Printed pages">
        <PrintedPages form={form} />
      </Section>
      <Section id="export" title="Export">
        <ExportRows projectId={project.id} />
      </Section>
      <Section id="deleted-chapters" title="Deleted chapters">
        <DeletedChapters projectId={project.id} initial={deleted} />
      </Section>
    </PageFrame>
  );
}
