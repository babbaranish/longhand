import { Button, Field, Input, Textarea } from "@/components/ui";
import { CopyConflict } from "./CopyConflict";
import { textBinding, type DraftForm } from "./useProjectDraft";

export function PrintedPages({ form }: { form: DraftForm }) {
  const author = form.draft.frontMatter.author?.trim() ?? "";

  return (
    <>
      <Field label="Author name" error={form.errors["frontMatter.author"]}>
        <Input {...textBinding(form, "frontMatter.author")} />
      </Field>
        <CopyConflict form={form} name="frontMatter.author" />
      <Field
        label="Copyright"
        hint={author ? undefined : "Add an author name to use a standard notice."}
        error={form.errors["frontMatter.copyright"]}
      >
        <Textarea {...textBinding(form, "frontMatter.copyright")} />
      </Field>
        <CopyConflict form={form} name="frontMatter.copyright" />
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={!author}
          onClick={() =>
            form.change(
              "frontMatter.copyright",
              `Copyright © ${new Date().getFullYear()} ${author}. All rights reserved.`,
              true,
            )
          }
        >
          Use a standard notice
        </Button>
      </div>
      <Field label="Dedication" error={form.errors["frontMatter.dedication"]}>
        <Textarea {...textBinding(form, "frontMatter.dedication")} />
      </Field>
        <CopyConflict form={form} name="frontMatter.dedication" />
      <Field label="Acknowledgements" error={form.errors["frontMatter.acknowledgements"]}>
        <Textarea {...textBinding(form, "frontMatter.acknowledgements")} />
      </Field>
        <CopyConflict form={form} name="frontMatter.acknowledgements" />
    </>
  );
}
