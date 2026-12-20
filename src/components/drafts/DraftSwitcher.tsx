"use client";

import { ChevronDown, Columns2 } from "lucide-react";
import { Menu, type MenuItem } from "@/components/ui";
import type { Draft, TreeNode } from "@/lib/types";
import { isComing, sidesOf } from "./draft-list";
import { useDrafts } from "./use-drafts";

/** Two drafts may have the same name, but the menu tells its entries apart by what they say. */
function labels(drafts: Draft[]): string[] {
  const used = new Map<string, number>();
  return drafts.map((draft) => {
    const label = draft.isPrimary ? `${draft.name} (primary)` : draft.name;
    const count = (used.get(label) ?? 0) + 1;
    used.set(label, count);
    return count > 1 ? `${label} (${count})` : label;
  });
}

/** Says above the page which draft is open, and opens another. Nothing at all for a chapter with one draft. */
export function DraftSwitcher({ node, documentId, onOpen, onCompare }: {
  node: TreeNode;
  documentId: string;
  onOpen(documentId: string): void;
  onCompare(left: string, right: string): void;
}) {
  const drafts = useDrafts(node.id).drafts?.filter((draft) => !isComing(draft)) ?? [];
  const current = drafts.find((draft) => draft.id === documentId);
  if (!current || (drafts.length < 2 && current.isPrimary)) return null;

  const names = labels(drafts);
  // The primary one is what a writer holds another draft against.
  const other = drafts.find((draft) => draft !== current);
  const items: MenuItem[] = drafts.map((draft, i) => ({ label: names[i], current: draft === current, onSelect: () => onOpen(draft.id) }));
  if (other) items.push({ label: `Compare with ${other.name}`, icon: Columns2, onSelect: () => onCompare(...sidesOf(current, other)) });
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2 text-sm text-ink-soft print:hidden">
      <Menu
        label={`Draft: ${current.name}. Choose another draft`} items={items}
        trigger={
          <span className="flex min-h-8 max-w-[min(22rem,70vw)] items-center gap-1 px-2 touch:min-h-11">
            <span className="truncate">{current.name}</span>
            <ChevronDown aria-hidden="true" size={16} strokeWidth={1.75} className="shrink-0" />
          </span>
        }
      />
      <span>{current.isPrimary ? "Primary draft" : "Not the primary draft"}</span>
    </div>
  );
}
