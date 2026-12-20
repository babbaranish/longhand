import { Field, Input, Select, Textarea } from "@/components/ui";
import { CLOTHS, PROJECT_STATUSES, PROJECT_TYPES, type Cloth } from "@/lib/types";
import { CopyConflict } from "./CopyConflict";
import { textBinding, type DraftForm } from "./useProjectDraft";

const TYPE_LABELS: Record<(typeof PROJECT_TYPES)[number], string> = {
  novel: "Novel",
  novella: "Novella",
  short_story: "Short story",
  poetry: "Poetry",
  screenplay: "Screenplay",
  essay: "Essay",
};

const STATUS_LABELS: Record<(typeof PROJECT_STATUSES)[number], string> = {
  idea: "Idea",
  outlining: "Outlining",
  drafting: "Drafting",
  editing: "Editing",
  completed: "Completed",
};

const CLOTH_LABELS: Record<Cloth, string> = {
  bottle: "Bottle green",
  oxblood: "Oxblood",
  navy: "Navy",
  ochre: "Ochre",
  plum: "Plum",
  slate: "Slate",
};

export function BookFields({ form }: { form: DraftForm }) {
  const { draft, errors, change } = form;

  return (
    <>
      <Field label="Title" error={errors.title}>
        <Input {...textBinding(form, "title")} />
      </Field>
      <CopyConflict form={form} name="title" />
      <Field label="Subtitle" error={errors.subtitle}>
        <Input {...textBinding(form, "subtitle")} />
      </Field>
      <CopyConflict form={form} name="subtitle" />
      <Field label="Type">
        <Select value={draft.type} onChange={(event) => change("type", event.target.value, true)}>
          {PROJECT_TYPES.map((type) => (
            <option key={type} value={type}>
              {TYPE_LABELS[type]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Genre" error={errors.genre}>
        <Input {...textBinding(form, "genre")} />
      </Field>
      <CopyConflict form={form} name="genre" />
      <Field label="Status">
        <Select value={draft.status} onChange={(event) => change("status", event.target.value, true)}>
          {PROJECT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Target words"
        hint="Leave empty for no target."
        error={errors.targetWords}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          className="max-w-48"
          value={draft.targetWords ?? ""}
          onChange={(event) =>
            change("targetWords", event.target.value === "" ? null : Number(event.target.value))
          }
          onBlur={() => form.commit("targetWords")}
        />
      </Field>
      <CopyConflict form={form} name="targetWords" />
      <Field label="Short description" error={errors.description}>
        <Textarea {...textBinding(form, "description")} />
      </Field>
      <CopyConflict form={form} name="description" />
      <Field label="Synopsis" error={errors.synopsis}>
        <Textarea {...textBinding(form, "synopsis")} />
      </Field>
      <CopyConflict form={form} name="synopsis" />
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
                  className="block size-9 rounded-sm forced-color-adjust-none max-md:size-11 peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-green"
                  style={{ background: `var(--cloth-${cloth})` }}
                />
                <span className="sr-only">{CLOTH_LABELS[cloth]}</span>
              </label>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="flex h-32 w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm shadow-lift"
            style={{ background: `var(--cloth-${draft.cloth})`, color: `var(--cloth-${draft.cloth}-ink)` }}
          >
            <span className="max-h-full overflow-hidden font-serif text-sm" style={{ writingMode: "vertical-rl" }}>
              {draft.title || "Untitled"}
            </span>
          </div>
        </div>
      </fieldset>
    </>
  );
}
