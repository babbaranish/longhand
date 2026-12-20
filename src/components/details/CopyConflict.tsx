import { Button } from "@/components/ui";
import type { DraftForm } from "./useProjectDraft";

/**
 * Two versions of one field, shown beside it and announced when they appear. `other` is the one from another window,
 * while the field keeps what is being typed. Without it, the box holds unsent text from an earlier visit.
 */
export function ConflictBox({ text, other, onChoose }: { text: string; other: boolean; onChoose(useText: boolean): void }) {
  return (
    <div role="alert" className="grid gap-3 rounded-sm bg-rail p-4 text-sm">
      <p>
        {other
          ? "This was changed on another device. The field keeps your text, which is not saved yet. The other version is below."
          : "This was changed on another device. You had unsent text here, shown below. The field keeps the other version."}
      </p>
      <p className="font-serif wrap-anywhere whitespace-pre-wrap">{text || "(Empty)"}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onChoose(true)}>
          Use this text
        </Button>
        <Button size="sm" variant="quiet" onClick={() => onChoose(false)}>
          {other ? "Keep my text" : "Discard"}
        </Button>
      </div>
    </div>
  );
}

export function CopyConflict({ form, name }: { form: DraftForm; name: string }) {
  const other = Object.hasOwn(form.others, name);
  if (!other && !Object.hasOwn(form.conflicts, name)) return null;
  const text = other ? form.others[name] : form.conflicts[name];
  return <ConflictBox text={String(text ?? "")} other={other} onChoose={(useText) => form.resolveConflict(name, useText)} />;
}
