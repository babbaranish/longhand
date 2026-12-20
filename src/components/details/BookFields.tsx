import { Field, Input, Select, Textarea } from "@/components/ui";
import { choiceOf, CLOTH_LABELS, STATUS_CHOICES, statusLabel, TYPE_LABELS } from "@/components/shelf/format";
import { CLOTHS, PROJECT_TYPES } from "@/lib/types";
import { standsUpright } from "@/lib/spine";
import { CopyConflict } from "./CopyConflict";
import { textBinding, type DraftForm } from "./useProjectDraft";

export function AboutFields({ form }: { form: DraftForm }) {
  const { errors } = form;
  return (
    <>
      <Field label="Title" required error={errors.title}>
        <Input {...textBinding(form, "title")} />
      </Field>
      <CopyConflict form={form} name="title" />
      <Field label="Subtitle" error={errors.subtitle}>
        <Input {...textBinding(form, "subtitle")} />
      </Field>
      <CopyConflict form={form} name="subtitle" />
      <Field label="Short description" hint="A line or two, shown with the book in your library." error={errors.description}>
        <Textarea {...textBinding(form, "description")} />
      </Field>
      <CopyConflict form={form} name="description" />
      <Field label="Synopsis" error={errors.synopsis}>
        <Textarea {...textBinding(form, "synopsis")} />
      </Field>
      <CopyConflict form={form} name="synopsis" />
    </>
  );
}

/** What is not a number stays as it was typed, so that the field can say so. A number field would report it as empty. */
function targetOf(text: string): number | string | null {
  const digits = text.replace(/[\s,]/g, "");
  if (digits === "") return null;
  return /^\d+$/.test(digits) ? Number(digits) : text;
}

export function PlanFields({ form }: { form: DraftForm }) {
  const { draft, errors, change } = form;
  return (
    <>
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Field label="Type">
          <Select value={draft.type} onChange={(event) => change("type", event.target.value, true)}>
            {PROJECT_TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
          </Select>
        </Field>
        <Field label="Genre" error={errors.genre}>
          <Input {...textBinding(form, "genre")} />
        </Field>
        <Field label="Status" hint={draft.archivedAt ? "This book is archived. You can unarchive it in your library." : undefined}>
          <Select value={choiceOf(draft.status)} onChange={(event) => change("status", event.target.value, true)}>
            {STATUS_CHOICES.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
          </Select>
        </Field>
        <Field label="Target words" hint="Leave empty for no target." error={errors.targetWords}>
          <Input
            inputMode="numeric"
            autoComplete="off"
            className="tabular-nums"
            value={draft.targetWords ?? ""}
            onChange={(event) => change("targetWords", targetOf(event.target.value))}
            onBlur={() => form.commit("targetWords")}
          />
        </Field>
      </div>
      <CopyConflict form={form} name="genre" />
      <CopyConflict form={form} name="targetWords" />
    </>
  );
}

export function ClothField({ form: { draft, change } }: { form: DraftForm }) {
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-3 text-sm font-medium">Cloth colour: {CLOTH_LABELS[draft.cloth]}</legend>
      <div className="flex items-start gap-6">
        <div className="flex flex-wrap gap-3">
          {CLOTHS.map((cloth) => (
            <label key={cloth} className="cursor-pointer">
              <input
                type="radio"
                name="cloth"
                value={cloth}
                checked={draft.cloth === cloth}
                onChange={() => change("cloth", cloth, true)}
                className="peer sr-only"
              />
              <span
                className="block size-9 rounded-sm forced-color-adjust-none touch:size-11 peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-green"
                style={{ background: `var(--cloth-${cloth})` }}
              />
              <span className="sr-only">{CLOTH_LABELS[cloth]}</span>
            </label>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="flex h-32 w-8 shrink-0 items-center justify-center overflow-hidden py-1.5 rounded-sm shadow-lift"
          style={{ background: `var(--cloth-${draft.cloth})`, color: `var(--cloth-${draft.cloth}-ink)` }}
        >
          <span className="max-h-full truncate font-serif text-sm" style={{ writingMode: "vertical-rl", textOrientation: standsUpright(draft.title) ? "mixed" : "sideways" }}>
            {draft.title || "Untitled"}
          </span>
        </div>
      </div>
    </fieldset>
  );
}
