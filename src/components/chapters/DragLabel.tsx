"use client";

import { DragOverlay } from "@dnd-kit/core";
import { createPortal } from "react-dom";
import type { OutlineRow } from "@/lib/outline";

/** The title that follows the pointer, with the reason when the row can't be dropped there. */
export function DragLabel({ row, home, refusal }: { row: OutlineRow; home: Element; refusal: string | null }) {
  return createPortal(
    <DragOverlay dropAnimation={null}>
      <div className="relative mr-11 flex h-full max-h-11 items-center rounded-sm bg-raised px-3 font-serif text-[0.9375rem] text-ink shadow-float">
        <span className="truncate">{row.label}</span>
        {refusal && (
          <span className="absolute top-full left-0 mt-1 rounded-sm bg-raised px-3 py-1.5 font-sans text-xs text-danger shadow-float">
            {refusal}
          </span>
        )}
      </div>
    </DragOverlay>,
    home,
  );
}
