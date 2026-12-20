"use client";

import { StickyNote } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ConflictBox } from "@/components/details/CopyConflict";
import { Button, Field, Textarea } from "@/components/ui";
import type { OutlineText, TextField } from "./text";

interface PlanTextProps {
  id: string;
  name: string;
  text: OutlineText;
  description: string;
  notes: string;
}

/** The newest text: what was typed and not saved yet, else what the tree holds. */
function useNewest(text: OutlineText, id: string, field: TextField, stored: string) {
  return useSyncExternalStore(text.subscribe, () => text.typedIn(id, field)) ?? stored;
}

/** Summary and notes as they are read. A click on either one starts editing it. */
export function PlanReading({ id, text, description, notes, onEdit }: PlanTextProps & { onEdit(field: TextField): void }) {
  const summary = useNewest(text, id, "description", description);
  const noted = useNewest(text, id, "notes", notes);
  const undecided = useSyncExternalStore(text.subscribe, () =>
    (["description", "notes"] as const).some((field) => text.otherIn(id, field) !== null || text.conflictIn(id, field) !== null));
  const edit = (field: TextField) => () => {
    // Selecting words to copy ends in a click too.
    if (window.getSelection()?.isCollapsed !== false) onEdit(field);
  };
  if (!summary && !noted && !undecided) return null;
  return (
    <div className="grid max-w-[65ch] cursor-text gap-1.5 pt-0.5 pb-2 wrap-anywhere">
      {summary && (
        <p onClick={edit("description")} className="line-clamp-6 font-serif text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{summary}</p>
      )}
      {noted && (
        <p onClick={edit("notes")} className="flex gap-2 text-sm text-ink-soft">
          <StickyNote aria-hidden="true" size={14} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <span className="sr-only">Notes:</span>
          <span className="line-clamp-4 min-w-0 whitespace-pre-wrap">{noted}</span>
        </p>
      )}
      {undecided && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={edit("description")}>There are two versions. Choose one</Button>
      )}
    </div>
  );
}

const FIELDS = {
  description: { label: "Summary", hint: "What happens here", max: 10_000 },
  notes: { label: "Notes", hint: "Ideas, questions, things to check", max: 20_000 },
};

export function PlanFields({ focus, ...item }: PlanTextProps & { focus: TextField }) {
  return (
    <div className="grid max-w-[65ch] gap-4 pt-1 pb-4">
      <TextBox field="description" focus={focus === "description"} stored={item.description} {...item} />
      <TextBox field="notes" focus={focus === "notes"} stored={item.notes} {...item} />
    </div>
  );
}

function TextBox({ id, name, text, field, stored, focus }: PlanTextProps & { field: TextField; stored: string; focus: boolean }) {
  const { label, hint, max } = FIELDS[field];
  const value = useNewest(text, id, field, stored);
  const other = useSyncExternalStore(text.subscribe, () => text.otherIn(id, field));
  const conflict = useSyncExternalStore(text.subscribe, () => text.conflictIn(id, field));
  const box = useRef<HTMLTextAreaElement>(null);
  // A field taken off the page with the cursor in it sends no blur.
  useEffect(() => () => text.blur(id, field), [text, id, field]);

  return (
    <div className="grid gap-2">
      <Field label={label}>
        <Textarea
          ref={box}
          aria-label={`${label} of ${name}`}
          value={value}
          placeholder={hint}
          maxLength={max}
          autoFocus={focus}
          onChange={(event) => text.change(id, field, event.target.value)}
          onFocus={(event) => {
            text.focus(id, field);
            const end = event.target.value.length;
            if (event.target.selectionStart === 0) event.target.setSelectionRange(end, end);
          }}
          onBlur={() => text.blur(id, field)}
          className={field === "description" ? "min-h-20 font-serif leading-relaxed" : "min-h-20"}
        />
      </Field>
      {(other ?? conflict) !== null && (
        <ConflictBox
          text={(other ?? conflict)!}
          other={other !== null}
          onChoose={(useText) => {
            text.resolve(id, field, useText);
            box.current?.focus();
          }}
        />
      )}
    </div>
  );
}
