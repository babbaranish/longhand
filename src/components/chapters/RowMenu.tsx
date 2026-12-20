"use client";

import { Ellipsis } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Menu, type MenuItem } from "@/components/ui";

const dots = (
  <span className="flex size-7 items-center justify-center touch:size-11"><Ellipsis aria-hidden="true" size={18} strokeWidth={1.75} /></span>
);

/** A menu for each of hundreds of rows. Until it is first opened it is only its button, and `items` is asked on every opening. */
export function RowMenu({ label, tabStop = true, items }: { label: string; tabStop?: boolean; items(): MenuItem[] }) {
  const [shown, setShown] = useState<MenuItem[] | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  /** the `detail` of the click that asked for the menu: 0 from the keyboard */
  const asked = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (asked.current === null) return;
    const click = new MouseEvent("click", { bubbles: true, detail: asked.current });
    asked.current = null;
    const button = root.current?.querySelector("button");
    button?.focus();
    button?.dispatchEvent(click);
  }, [shown]);

  return (
    // The row opens, renames and drags on these events; the menu's own clicks must not.
    <span
      ref={root}
      data-control
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onClickCapture={(event) => {
        if ((event.target as Element).closest('[role="menu"]')) return;
        // Noted here and not in the button's own onClick, which is gone by the time that would run.
        if (!shown) asked.current = event.detail;
        setShown(items());
      }}
      onBlur={(event) => {
        // Safari takes the focus away as an item is pressed, so an open menu stays.
        if (!root.current?.contains(event.relatedTarget) && !root.current?.querySelector(":popover-open")) setShown(null);
      }}
    >
      {shown ? <Menu label={label} trigger={dots} items={shown} /> : (
        <button
          type="button"
          tabIndex={tabStop ? undefined : -1}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={false}
          className="inline-flex items-center justify-center rounded-sm text-ink hover:bg-ink/8"
        >
          {dots}
        </button>
      )}
    </span>
  );
}
