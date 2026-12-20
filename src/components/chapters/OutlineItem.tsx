"use client";

import { useSortable } from "@dnd-kit/sortable";
import { ChevronDown, ChevronRight } from "lucide-react";
import { memo, useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { spokenName, type OutlineRow } from "@/lib/outline";

const format = new Intl.NumberFormat("en");
const counted = (n: number, noun: string) => `${format.format(n)} ${n === 1 ? noun : `${noun}s`}`;

/** Titles start here, so the gutter to their left can hold the chapter number. Levels step in little: titles need the width. */
const titleStart = (depth: number) => `${36 + depth * 10}px`;

interface ItemProps {
  row: OutlineRow;
  open: boolean;
  tabStop: boolean;
  renaming: boolean;
  /** this row, or the row it sits in, is being dragged */
  lifted: boolean;
  /** where the dragged row would land, against this one */
  line: "top" | "bottom" | null;
  lineDepth: number;
  menu: ReactNode;
  onToggle(id: string): void;
  /** `title` is null when the writer cancelled; `byKey` when Enter or Escape ended it */
  onRenamed(id: string, title: string | null, byKey: boolean): void;
}

function Item({ row, open, tabStop, renaming, lifted, line, lineDepth, menu, onToggle, onRenamed }: ItemProps) {
  const { setNodeRef, setActivatorNodeRef, listeners } = useSortable({
    id: row.id,
    disabled: { draggable: row.kind === "section" || renaming, droppable: false },
    animateLayoutChanges: () => false,
  });
  const ref = useCallback((element: HTMLDivElement | null) => {
    setNodeRef(element);
    setActivatorNodeRef(element);
  }, [setNodeRef, setActivatorNodeRef]);

  const { kind, label } = row;
  const heading = kind === "part" || kind === "section";
  const name = spokenName(row);
  const Chevron = row.expanded ? ChevronDown : ChevronRight;

  return (
    <div
      ref={ref}
      role="treeitem"
      aria-label={`${name}, ${kind === "section" ? counted(row.childCount, "page") : counted(row.words, "word")}`}
      aria-level={row.depth + 1}
      aria-posinset={row.position}
      aria-setsize={row.setSize}
      aria-expanded={row.expanded ?? undefined}
      aria-selected={open}
      tabIndex={tabStop ? 0 : -1}
      data-row={row.id}
      style={{ "--start": titleStart(row.depth) } as CSSProperties}
      className={cx(
        "group/row relative flex cursor-default items-center pl-(--start) -outline-offset-2 select-none [-webkit-touch-callout:none]",
        "max-md:min-h-11",
        kind === "part" ? "mt-5 min-h-9 pr-9 max-md:pr-12" : kind === "section" ? "min-h-9 pr-2" : "pr-12",
        kind === "scene" ? "min-h-8" : "py-1",
        kind === "chapter" || kind === "page" ? "min-h-9" : "",
        row.id === "section:back" && "mt-5",
        !heading && "hover:bg-[color-mix(in_srgb,var(--ink)_5%,var(--rail))] focus-visible:bg-[color-mix(in_srgb,var(--ink)_5%,var(--rail))] has-[[data-actions]:focus-within]:bg-[color-mix(in_srgb,var(--ink)_5%,var(--rail))]",
        !heading && menu !== null && "pointer-coarse:pr-24",
        lifted && "opacity-40",
      )}
      {...listeners}
    >
      <span className={cx("flex min-w-0 items-baseline", renaming && "flex-1")}>
        {kind === "chapter" && label !== `Chapter ${row.number}` && (
          <span className="mr-2 -ml-9 w-7 shrink-0 text-right text-xs text-ink-soft tabular-nums">{row.number}</span>
        )}
        {renaming ? (
          <Rename row={row} name={name} onRenamed={onRenamed} />
        ) : (
          <span
            title={label}
            className={cx(
              "min-w-0",
              kind === "chapter" ? "line-clamp-2 leading-snug wrap-break-word" : "truncate",
              kind === "section" ? "text-sm text-ink-soft" : "font-serif",
              kind === "part" && "text-base font-semibold",
              kind === "scene" && "text-sm",
              (kind === "chapter" || kind === "page") && "text-[0.9375rem]",
              !row.title && "text-ink-soft",
              open && "font-semibold",
              // A part has no leaf to turn green.
              open && kind === "part" && "text-green",
            )}
          >
            {label}
          </span>
        )}
      </span>
      {row.expanded !== null && !renaming && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${row.expanded ? "Collapse" : "Expand"} ${name}`}
          onClick={() => onToggle(row.id)}
          data-control
          className={cx(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-ink-soft hover:text-ink max-md:size-11",
            !heading && "ml-auto",
          )}
        >
          <Chevron aria-hidden="true" size={heading ? 16 : 14} strokeWidth={1.75} />
        </button>
      )}
      {kind === "part" && !renaming && (
        <span className="ml-auto shrink-0 pl-2 text-xs text-ink-soft tabular-nums">{counted(row.words, "word")}</span>
      )}
      {kind !== "section" && !renaming && (
        // Laid over the end of the title, so showing it never re-wraps the title or changes the row's height.
        <span
          data-actions
          className={cx(
            "absolute inset-y-0 flex items-center opacity-0 focus-within:opacity-100 group-hover/row:opacity-100 group-focus-visible/row:opacity-100 pointer-coarse:opacity-100",
            heading ? "right-1" : "bg-[color-mix(in_srgb,var(--ink)_5%,var(--rail))] pl-2 pointer-coarse:bg-transparent",
            !heading && (row.expanded === null ? "right-12" : "right-19 max-md:right-23 pointer-coarse:right-12"),
          )}
        >
          {!heading && (
            <span className="text-xs text-ink-soft tabular-nums pointer-coarse:hidden">{format.format(row.words)}</span>
          )}
          {menu && (
            // The row opens, renames and drags on these events; the menu's own clicks must not.
            <span data-control onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
              {menu}
            </span>
          )}
        </span>
      )}
      {row.bar !== null && (
        // Leaves are as tall as their rows and share hairlines, so with the page beside them they read as one block.
        // Below md the list is a drawer with no page next to it, so each leaf closes its own right edge.
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-11">
          <span
            style={{ width: row.bar ? `${row.bar * 100}%` : undefined }}
            className={cx(
              "absolute right-0 bottom-0 min-w-2 transition-[width] duration-180 ease-out",
              open
                ? "-top-px bg-green"
                : row.bar
                  ? "-top-px border-y border-l border-line bg-page max-md:border-r"
                  : "border-b border-line",
            )}
          />
        </span>
      )}
      {line && (
        <span
          aria-hidden="true"
          style={{ left: titleStart(lineDepth) }}
          className={cx("pointer-events-none absolute right-0 z-10 h-1 bg-green", line === "top" ? "-top-0.5" : "-bottom-0.5")}
        />
      )}
    </div>
  );
}

function Rename({ row, name, onRenamed }: Pick<ItemProps, "row" | "onRenamed"> & { name: string }) {
  const input = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const end = (title: string | null, byKey: boolean) => {
    if (ended.current) return;
    ended.current = true;
    onRenamed(row.id, title, byKey);
  };

  return (
    <input
      ref={input}
      aria-label={`Title of ${name}`}
      defaultValue={row.title}
      placeholder={row.label}
      maxLength={300}
      autoComplete="off"
      data-control
      onBlur={(event) => end(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") end(event.currentTarget.value, true);
        else if (event.key === "Escape") {
          event.preventDefault();
          end(null, true);
        }
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      className={cx(
        "-ml-1.5 h-7 min-w-0 flex-1 rounded-sm border border-line-strong bg-page px-1 font-serif select-text max-md:h-9 max-md:text-base",
        row.kind === "part" ? "text-base font-semibold" : row.kind === "scene" ? "text-sm" : "text-[0.9375rem]",
      )}
    />
  );
}

const same = (a: object, b: object) =>
  Object.entries(a).every(([key, value]) => Object.is(value, (b as Record<string, unknown>)[key]));

/** Rows are rebuilt whenever a word count changes, so they are compared by value: only changed rows render. */
export const OutlineItem = memo(Item, ({ row: a, ...before }, { row: b, ...after }) => same(a, b) && same(before, after));
