import { Button } from "@/components/ui";
import type { DraftForm } from "./useProjectDraft";

/** Unsent text from an earlier visit, shown beside the field it belongs to. Announced when it appears. */
export function CopyConflict({ form, name }: { form: DraftForm; name: string }) {
  if (!Object.hasOwn(form.conflicts, name)) return null;
  return (
    <div role="alert" className="grid gap-3 rounded-sm bg-rail p-4 text-sm">
      <p>This was changed on another device. You had unsent text here, shown below. The field keeps the other version.</p>
      <p className="font-serif whitespace-pre-wrap">{String(form.conflicts[name] ?? "")}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => form.resolveConflict(name, true)}>
          Use this text
        </Button>
        <Button size="sm" variant="quiet" onClick={() => form.resolveConflict(name, false)}>
          Discard
        </Button>
      </div>
    </div>
  );
}
