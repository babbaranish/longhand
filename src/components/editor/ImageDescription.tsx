"use client";

import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Field, Input } from "@/components/ui";

/** Asks what the selected image shows. It follows the editor in the page, so Tab leads from the image to here. */
export function ImageDescription({ editor, pos, alt }: { editor: Editor; pos: number; alt: string }) {
  function save(value: string) {
    if (value !== alt && editor.state.doc.nodeAt(pos)?.type.name === "image") {
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "alt", value));
    }
  }

  return (
    <div className="editor-popover image-description">
      <Field label="Describe this image" hint="For readers who can't see it.">
        <Input
          defaultValue={alt}
          maxLength={500}
          autoComplete="off"
          onBlur={(event) => save(event.currentTarget.value.trim())}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") event.currentTarget.value = alt;
            else save(event.currentTarget.value.trim());
            const { tr, doc } = editor.state;
            if (event.key === "Enter") tr.setSelection(TextSelection.near(doc.resolve(pos + 1)));
            editor.view.dispatch(event.key === "Enter" ? tr.scrollIntoView() : tr);
            editor.view.focus();
          }}
        />
      </Field>
    </div>
  );
}
