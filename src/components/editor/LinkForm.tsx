"use client";

import type { Editor } from "@tiptap/react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { safeHref } from "@/lib/editor/paste";

export function LinkForm({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const form = useRef<HTMLFormElement>(null);
  const [existing] = useState<string | undefined>(() => editor.getAttributes("link").href);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const input = form.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  function close() {
    onClose();
    editor.commands.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("address"));
    const href = safeHref(typed);
    if (!href) {
      setError("That is not an address Longhand can use. Try one like example.com or name@example.com.");
      return;
    }
    const { empty } = editor.state.selection;
    if (existing) editor.chain().extendMarkRange("link").setLink({ href }).run();
    else if (empty) {
      editor.commands.insertContent({ type: "text", text: typed.trim(), marks: [{ type: "link", attrs: { href } }] });
    } else editor.commands.setLink({ href });
    close();
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      role="dialog"
      aria-label="Link"
      className="editor-popover link-form"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        // Leaving for somewhere else on the page closes it. Switching windows does not.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose();
      }}
    >
      <Field label="Link address" error={error}>
        <Input name="address" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={existing} />
      </Field>
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" size="sm">
          {existing ? "Save link" : "Add link"}
        </Button>
        {existing && (
          <Button
            size="sm"
            variant="quiet"
            onClick={() => {
              editor.commands.unsetLink();
              close();
            }}
          >
            Remove link
          </Button>
        )}
      </div>
    </form>
  );
}
