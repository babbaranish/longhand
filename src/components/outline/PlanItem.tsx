"use client";

import { useSortable } from "@dnd-kit/sortable";
import { ChevronDown, ChevronRight, GripVertical, Milestone, NotebookPen } from "lucide-react";
import { memo, useCallback, type CSSProperties, type ReactNode } from "react";
import { counted, Rename, same } from "@/components/chapters/OutlineItem";
import { RowMenu } from "@/components/chapters/RowMenu";
import { STATUS } from "@/components/chapters/status";
import type { MenuItem } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { spokenName } from "@/lib/outline";
import { holdsChapters } from "@/lib/tree";
import { NODE_STATUSES, TEXT_KINDS, type NodeStatus } from "@/lib/types";
import { PlanFields, PlanReading } from "./PlanText";
import { doneOf, type PlanRow } from "./rows";
import type { OutlineText, TextField } from "./text";

/** What a row asks for. One function for all rows that never changes, so a row renders only when it changed itself. */
export interface PlanCommands {
  toggle(id: string): void;
  rename(id: string): void;
  renamed(id: string, title: string | null, byKey: boolean): void;
  status(id: string, status: NodeStatus): void;
  /** null closes the summary and notes again */
  details(id: string, field: TextField | null): void;
  open(id: string): void;
  menu(id: string): MenuItem[];
}

interface PlanItemProps {
  row: PlanRow;
  text: OutlineText;
  commands: PlanCommands;
  renaming: boolean;
  /** the field that gets the cursor when summary and notes open; null while they are closed */
  editing: TextField | null;
  /** nothing can be dragged or collapsed while only some items are shown */
  filtered: boolean;
  lifted: boolean;
  line: "top" | "bottom" | null;
  lineDepth: number;
  helpId: string;
}

const tool =
  "inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-sm text-ink-soft hover:bg-ink/8 hover:text-ink touch:h-11 touch:min-w-11";
const stop = {
  onMouseDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
  onTouchStart: (event: { stopPropagation(): void }) => event.stopPropagation(),
};
/** Tools a mouse brings up, and fingers always see. */
const shy = "opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100 touch:opacity-100";
/** Wider steps where there is room, so that the levels read at a glance. */
const inset = "[--step:0.75rem] @2xl:[--step:1.75rem]";

function Item({ row, text, commands, renaming, editing, filtered, lifted, line, lineDepth, helpId }: PlanItemProps) {
  const { id, kind } = row;
  const name = spokenName(row);
  const top = holdsChapters(kind);
  const Chevron = row.expanded ? ChevronDown : ChevronRight;
  const { Icon: StatusIcon } = STATUS[row.status];
  const textProps = { id, name, text, description: row.description, notes: row.notes };
  const collapses = row.expanded !== null && !filtered;

  return (
    <li
      data-row={id}
      aria-level={row.depth + 1}
      style={{ "--depth": row.depth } as CSSProperties}
      className={cx(
        inset, "group/item relative scroll-mt-32 pl-[calc(var(--depth)*var(--step))]",
        kind === "act" ? "mt-8 first:mt-2" : kind === "part" ? "mt-6 first:mt-2" : kind === "chapter" && "mt-2",
        lifted && "opacity-40",
      )}
    >
      <Grab id={id} disabled={renaming || filtered}>
        {collapses ? (
          <button
            type="button" aria-expanded={row.expanded!} aria-label={`Contents of ${name}`} title={row.expanded ? "Collapse" : "Expand"}
            onClick={() => commands.toggle(id)} {...stop} className={tool}
          >
            <Chevron aria-hidden="true" size={16} strokeWidth={1.75} />
          </button>
        ) : <span aria-hidden="true" className="w-7 shrink-0 touch:w-11" />}

        <div role="heading" aria-level={Math.min(6, row.depth + 3)} className="flex min-w-0 flex-1 basis-32 items-baseline">
          {renaming ? <Rename row={row} name={name} onRenamed={commands.renamed} /> : (
            <button
              type="button" data-title title="Rename" onClick={() => commands.rename(id)}
              className={cx(
                "min-w-0 cursor-text! rounded-sm py-0.5 text-left font-serif leading-snug wrap-anywhere touch:min-h-11",
                kind === "act" ? "text-xl font-semibold" : kind === "part" ? "text-lg font-semibold" : kind === "chapter" ? "text-[1.0625rem]" : "text-[0.9375rem]",
                kind === "plot" && "italic",
                !row.title && "text-ink-soft",
              )}
            >
              <Title row={row} />
            </button>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-1 @max-2xl:order-last @max-2xl:w-full @max-2xl:justify-between">
          <div {...stop} className="flex min-w-0 flex-wrap items-center gap-x-2 @max-2xl:flex-1 @max-2xl:gap-x-1">
            {top && <span className="text-xs text-ink-soft tabular-nums @max-2xl:order-last @max-2xl:pl-2">{doneOf(row)}</span>}
            <span className={cx("relative inline-flex items-center rounded-sm hover:bg-ink/8", row.status === "done" ? "text-green" : "text-ink-soft")}>
              <StatusIcon aria-hidden="true" size={14} strokeWidth={1.75} className="pointer-events-none absolute left-2" />
              <select
                aria-label={`Status of ${name}`}
                value={row.status}
                onChange={(event) => commands.status(id, event.target.value as NodeStatus)}
                className="h-7 cursor-pointer appearance-none rounded-sm bg-transparent pr-1 pl-7 text-xs touch:h-11 touch:text-base"
              >
                {NODE_STATUSES.map((status) => (
                  <option key={status} value={status} className="bg-raised text-ink">{STATUS[status].label}</option>
                ))}
              </select>
            </span>
            <span className="text-xs text-ink-soft tabular-nums @2xl:min-w-22 @2xl:text-right">
              {kind !== "plot" && counted(row.words, "word")}
            </span>
          </div>
          <div className={cx(shy, "flex items-center justify-end touch:ml-auto @2xl:min-w-28")}>
            <div {...stop} className="flex items-center">
              {TEXT_KINDS.includes(kind) && (
                <button type="button" aria-label={`Open ${name}`} onClick={() => commands.open(id)} className={cx(tool, "px-2 text-xs font-medium text-ink touch:text-sm")}>
                  Open
                </button>
              )}
              <button
                type="button" aria-expanded={editing !== null} aria-label={`Summary and notes of ${name}`} title="Summary and notes"
                onClick={() => commands.details(id, editing ? null : "description")} className={tool}
              >
                <NotebookPen aria-hidden="true" size={16} strokeWidth={1.75} />
              </button>
            </div>
            {/* Fingers press and hold the row instead, and have "Move to" in the menu. */}
            <button
              type="button" data-grip disabled={filtered} aria-label={`Move ${name}`} aria-describedby={helpId} title="Drag to move"
              className={cx(tool, "cursor-grab! disabled:opacity-40 pointer-coarse:hidden")}
            >
              <GripVertical aria-hidden="true" size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <span className={shy}><RowMenu label={`Actions for ${name}`} items={() => commands.menu(id)} /></span>
      </Grab>

      <div className="pl-8 touch:pl-12 @max-2xl:touch:pl-3">
        {editing
          ? <PlanFields focus={editing} {...textProps} />
          : <PlanReading onEdit={(field) => commands.details(id, field)} {...textProps} />}
      </div>

      {line && (
        <span
          aria-hidden="true"
          style={{ "--depth": lineDepth } as CSSProperties}
          className={cx(
            "pointer-events-none absolute right-0 left-[calc(var(--depth)*var(--step)+1.75rem)] z-10 h-1 bg-green",
            line === "top" ? "-top-0.5" : "-bottom-0.5",
          )}
        />
      )}
    </li>
  );
}

/** "Chapter 4, The Light" to a screen reader, with less of it on the screen where the type already tells. */
function Title({ row }: { row: PlanRow }) {
  const { kind, number, label, title, home } = row;
  if (kind === "plot") {
    return (
      <>
        <Milestone aria-hidden="true" size={14} strokeWidth={1.75} className="mr-2 inline shrink-0 align-[-0.1em] text-ink-soft" />
        <span className="sr-only">Plot point: </span>
        {label}
        <span className="ml-2 font-sans text-xs text-ink-soft not-italic">{home ? `in ${home}` : "for the whole book"}</span>
      </>
    );
  }
  if (!title) return label;
  const word = { act: "Act", part: "Part", chapter: "Chapter", scene: "Scene", page: "Page" }[kind];
  return (
    <>
      <span className="mr-2 font-sans text-sm font-normal text-ink-soft tabular-nums">
        <span className={holdsChapters(kind) ? undefined : "sr-only"}>{word} </span>{number}<span className="sr-only">, </span>
      </span>
      {title}
    </>
  );
}

/**
 * Draws again with every move of any drag, so it holds nothing itself. The whole line starts a drag, but the keyboard
 * only from the handle, which must therefore always be there.
 */
function Grab({ id, disabled, children }: { id: string; disabled: boolean; children: ReactNode }) {
  const { setNodeRef, setActivatorNodeRef, listeners } = useSortable({
    id, disabled: { draggable: disabled, droppable: false }, animateLayoutChanges: () => false,
  });
  const ref = useCallback((element: HTMLDivElement | null) => {
    setNodeRef(element);
    setActivatorNodeRef(element?.querySelector<HTMLElement>("[data-grip]") ?? null);
  }, [setNodeRef, setActivatorNodeRef]);
  return (
    <div ref={ref} {...listeners} className="flex flex-wrap items-center gap-x-1 [-webkit-touch-callout:none] touch:select-none">
      {children}
    </div>
  );
}

/** Compared by value: the rows are made anew whenever anything in the book changes. */
export const PlanItem = memo(Item, ({ row: a, ...before }, { row: b, ...after }) => same(a, b) && same(before, after));
