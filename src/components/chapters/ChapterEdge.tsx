"use client";

import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { ListTree, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type MouseEvent,
} from "react";
import { MoveDialog } from "@/components/outline/MoveDialog";
import { planRows, targetsFor } from "@/components/outline/rows";
import { Button, Menu, type MenuItem } from "@/components/ui";
import {
  blockOf, leafScale, outline, placeOf, project, samePlace, sectionId, spokenName, spokenPlace, steadyScale, step,
  type OutlineRow, type Place,
} from "@/lib/outline";
import { holdsChapters } from "@/lib/tree";
import type { NodeKind, Section, TreeNode } from "@/lib/types";
import { DragLabel } from "./DragLabel";
import { counted, OutlineItem } from "./OutlineItem";
import { useRowDrag } from "./useRowDrag";

interface ChapterEdgeProps {
  tree: TreeNode[];
  activeId: string | null;
  onOpen(id: string): void;
  /** Without an index the new row goes last. */
  onCreate(input: { kind: NodeKind; section: Section; parentId: string | null; index?: number }): void;
  onRename(id: string, title: string): void;
  /** A chapter or scene that was just added got its name with Enter, so the writer is ready to write in it. */
  onNamed?(nodeId: string): void;
  onMove(id: string, place: Place): void;
  onDuplicate(id: string): void;
  onDelete(id: string): void;
  /** Adds a link to the outline at the top. */
  onOpenOutline?(): void;
  /** The same rows with the words they have right now, also those not saved yet. */
  live?: TreeNode[];
}

/** A row asked for but not in the tree yet. */
interface Expected {
  kind: NodeKind;
  section: Section;
  parentId: string | null;
  known: Set<string>;
}

const noStrategy = () => null;
const rowElement = (list: Element | null, id: string) =>
  list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);

export function ChapterEdge({
  tree: saved, activeId, onOpen, onCreate, onRename, onNamed, onMove, onDuplicate, onDelete, onOpenOutline, live,
}: ChapterEdgeProps) {
  // Deferred, so counting in the list never holds up a key press. The counts replace the saved ones: a late
  // difference would be added to a tree that holds those words already.
  const counts = useDeferredValue(live);
  const tree = useMemo(() => {
    if (!counts || counts === saved) return saved;
    const words = new Map(counts.map((node) => [node.id, node.wordCount]));
    return saved.map((node) => ({ ...node, wordCount: words.get(node.id) ?? node.wordCount }));
  }, [saved, counts]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [focusId, setFocusId] = useState(activeId);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const pathname = usePathname();
  const [status, setStatus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const expected = useRef<Expected | null>(null);
  /** the new row that is getting its first name */
  const unnamed = useRef<string | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const latest = useRef<{
    toggle(id: string): void;
    renamed(id: string, title: string | null, byKey: boolean): void;
    menuFor(id: string): MenuItem[];
  } | null>(null);
  const helpId = useId();

  const all = useMemo(() => outline(tree), [tree]);
  const [heldScale, setHeldScale] = useState(() => leafScale(all));
  const scale = steadyScale(heldScale, leafScale(all));
  if (scale !== heldScale) setHeldScale(scale);
  const rows = useMemo(() => outline(tree, collapsed, scale), [tree, collapsed, scale]);
  // Same ids, same array: otherwise every word count would re-render every sortable row.
  const idKey = rows.map((row) => row.id).join("\n");
  const ids = useMemo(() => idKey.split("\n"), [idKey]);
  const statuses = useMemo(() => new Map(saved.map((node) => [node.id, node.status])), [saved]);
  const bookWords = tree.reduce((sum, node) => sum + node.wordCount, 0);

  const ancestors = (id: string | null) => {
    const found: string[] = [];
    let row = all.find((r) => r.id === id);
    while (row?.parentId) {
      const { parentId } = row;
      found.push(parentId);
      row = all.find((r) => r.id === parentId);
    }
    return found;
  };
  const expand = (opening: string[]) => {
    if (opening.some((id) => collapsed.has(id))) setCollapsed(new Set([...collapsed].filter((id) => !opening.includes(id))));
  };

  // Opening a chapter from anywhere, such as search, brings its row into view.
  const [lastActive, setLastActive] = useState(activeId);
  if (activeId !== lastActive) {
    setLastActive(activeId);
    setFocusId(activeId);
    expand(ancestors(activeId));
  }
  useEffect(() => {
    // A drawer is only shown after this, and nothing scrolls before that.
    const frame = requestAnimationFrame(() => {
      if (activeId) rowElement(list.current, activeId)?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId]);

  function focusRow(id: string) {
    setFocusId(id);
    rowElement(list.current, id)?.focus();
  }

  // A scene that is open inside a collapsed chapter marks the chapter instead.
  const openId = [activeId, ...ancestors(activeId)].find((id) => id && ids.includes(id));
  const tabStop = [focusId, openId].find((id) => id && ids.includes(id)) ?? rows[0].id;

  // ---- Adding ----
  function add(kind: NodeKind, section: Section, parentId: string | null, index?: number) {
    expected.current = { kind, section, parentId, known: new Set(tree.map((node) => node.id)) };
    expand([parentId ?? "", section === "body" ? "" : sectionId(section)]);
    onCreate({ kind, section, parentId, index });
  }

  useEffect(() => {
    const wanted = expected.current;
    const born = wanted && tree.find((node) => !wanted.known.has(node.id)
      && node.kind === wanted.kind && node.parentId === wanted.parentId && node.section === wanted.section);
    if (!wanted || !born) return;
    expected.current = null;
    unnamed.current = born.id;
    setRenamingId(born.id);
    setFocusId(born.id);
  }, [tree]);

  const active = all.find((row) => row.id === activeId);
  const currentChapter = active?.kind === "scene" ? active.parentId : active?.kind === "chapter" ? active.id : null;
  /** Below the chapter the writer is in, or last in the part that is open. */
  function addChapter() {
    const chapter = all.find((row) => row.id === currentChapter);
    if (chapter) return add("chapter", "body", placeOf(chapter).parentId, chapter.index + 1);
    const part = [activeId, ...ancestors(activeId)].find((id) => holdsChapters(all.find((row) => row.id === id)?.kind));
    const last = all.filter((row) => row.depth === 0 && row.section === "body").at(-1);
    add("chapter", "body", part ?? (last && holdsChapters(last.kind) ? last.id : null));
  }

  // ---- Moving ----
  function move(id: string, place: Place | null) {
    const row = all.find((r) => r.id === id);
    if (!row || !place || samePlace(place, placeOf(row))) return;
    if (place.parentId) expand([place.parentId]);
    onMove(id, { parentId: place.parentId, section: place.section, index: place.index });
  }
  function moveFromMenu(id: string, place: Place | null) {
    if (!place) return;
    move(id, place);
    setStatus(moved(id, place));
    focusRow(id);
  }
  const plan = useMemo(() => (movingId ? planRows(tree) : []), [movingId, tree]);
  const moving = plan.find((row) => row.id === movingId);
  function endMove(id: string) {
    setMovingId(null);
    // Once the dialog is gone: the menu button it would give the focus back to is only there while its row has it.
    requestAnimationFrame(() => focusRow(id));
  }
  const { context, dragged, lifted, landing: line, moved } = useRowDrag({
    rows, all, list, where: (id, place) => spokenPlace(all, id, place), onStart: () => setRenamingId(null), onDrop: move,
    land: (id, over, offset) => project(rows, id, over, offset),
  });

  // ---- Rows ----
  function menuFor(id: string): MenuItem[] {
    const row = all.find((r) => r.id === id);
    if (!row) return [];
    const { kind, section } = row;
    const parentId = placeOf(row).parentId;
    const parent = all.find((r) => r.id === parentId);
    const parts = kind === "chapter" ? all.filter((r) => holdsChapters(r.kind) && r.id !== parentId) : [];
    const below = row.index + 1;
    const up = step(all, id, -1);
    const down = step(all, id, 1);
    const otherSection = section === "front" ? "back" : "front";
    return [
      { label: "Rename", onSelect: () => setRenamingId(id) },
      ...(holdsChapters(kind) ? [{ label: "Add chapter", onSelect: () => add("chapter", "body", id) }] : []),
      ...(kind === "chapter" ? [
        { label: "Add scene", onSelect: () => add("scene", "body", id) },
        { label: "Add chapter below", onSelect: () => add("chapter", "body", parentId, below) },
      ] : []),
      ...(kind === "scene" ? [{ label: "Add scene below", onSelect: () => add("scene", "body", parentId, below) }] : []),
      ...(kind === "page" ? [{ label: "Add page below", onSelect: () => add("page", section, null, below) }] : []),
      { label: "Duplicate", onSelect: () => { expected.current = null; onDuplicate(id); focusRow(id); } },
      { label: "Move up", disabled: !up, onSelect: () => moveFromMenu(id, up) },
      { label: "Move down", disabled: !down, onSelect: () => moveFromMenu(id, down) },
      ...(kind === "page" ? [] : [{ label: "Move to…", onSelect: () => setMovingId(id) }]),
      ...parts.map((part) => ({
        label: `Move into ${shorten(spokenName(part))}`,
        onSelect: () => moveFromMenu(id, { parentId: part.id, section: "body", index: part.childCount }),
      })),
      ...(kind === "chapter" && parent ? [{
        label: `Move out of ${parent.kind}`,
        onSelect: () => moveFromMenu(id, { parentId: null, section: "body", index: parent.index + 1 }),
      }] : []),
      ...(kind === "page" ? [{
        label: `Move to ${otherSection} matter`,
        onSelect: () => moveFromMenu(id, {
          parentId: null, section: otherSection, index: all.find((r) => r.id === sectionId(otherSection))!.childCount,
        }),
      }] : []),
      { label: "Delete", danger: true, onSelect: () => remove(id) },
    ];
  }
  function remove(id: string) {
    const block = blockOf(rows, id);
    const at = rows.findIndex((row) => row.id === id);
    const neighbour = rows[at + block.length] ?? rows[at - 1];
    focusRow((neighbour.kind === "section" ? rows[at - 1] : neighbour).id);
    onDelete(id);
  }

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
  };
  const renamed = (id: string, title: string | null, byKey: boolean) => {
    setRenamingId(null);
    const row = all.find((r) => r.id === id);
    const ready = unnamed.current === id && byKey && title !== null && (row?.kind === "chapter" || row?.kind === "scene");
    unnamed.current = null;
    const next = title?.trim();
    if (next !== undefined && next !== row?.title) onRename(id, next);
    if (ready && onNamed) onNamed(id);
    else if (byKey) focusRow(id);
  };
  const activate = (row: OutlineRow) => {
    if (row.kind !== "section") onOpen(row.id);
    else if (row.expanded !== null) toggle(row.id);
  };

  // Rows and sensors hold on to one function each, so a parent passing new callbacks does not re-render them.
  useLayoutEffect(() => { latest.current = { toggle, renamed, menuFor }; });
  const onToggle = useCallback((id: string) => latest.current?.toggle(id), []);
  const menuItems = useCallback((id: string) => latest.current?.menuFor(id) ?? [], []);
  const onRenamed = useCallback((id: string, title: string | null, byKey: boolean) => latest.current?.renamed(id, title, byKey), []);

  /** The row an event belongs to, or undefined when a button, menu or title field inside the row handles it. */
  const rowFrom = (event: { target: EventTarget }) => {
    const target = event.target as Element;
    if (target.closest("[data-control]")) return undefined;
    const id = target.closest("[data-row]")?.getAttribute("data-row");
    return rows.find((row) => row.id === id);
  };

  function onClick(event: MouseEvent) {
    const row = rowFrom(event);
    if (!row) return;
    activate(row);
  }
  function onDoubleClick(event: MouseEvent) {
    const row = rowFrom(event);
    if (row && row.kind !== "section") setRenamingId(row.id);
  }
  function onKeyDown(event: KeyboardEvent) {
    const row = rowFrom(event);
    if (!row || dragged || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = rows.indexOf(row);
    const go = (to: OutlineRow | undefined) => to && focusRow(to.id);
    switch (event.key) {
      case "ArrowDown": go(rows[at + 1]); break;
      case "ArrowUp": go(rows[at - 1]); break;
      case "Home": go(rows[0]); break;
      case "End": go(rows.at(-1)); break;
      case "ArrowRight":
        if (row.expanded === false) toggle(row.id);
        else if (row.expanded) go(rows[at + 1]);
        break;
      case "ArrowLeft":
        if (row.expanded) toggle(row.id);
        else go(rows.find((r) => r.id === row.parentId));
        break;
      case "Enter": activate(row); break;
      case "F2": if (row.kind !== "section") setRenamingId(row.id); break;
      default: {
        // Space picks a row up in the row's own handler; here it only must not scroll the list.
        if (event.key === " ") break;
        if (event.key.length !== 1) return;
        const fresh = event.timeStamp - typed.current.at > 600;
        const text = (fresh ? "" : typed.current.text) + event.key.toLowerCase();
        typed.current = { text, at: event.timeStamp };
        // The first letter moves on from this row; more letters narrow the search and may stay on it.
        const from = at + (text.length === 1 ? 1 : 0);
        go([...rows.slice(from), ...rows.slice(0, from)].find((r) => r.label.toLowerCase().startsWith(text)));
      }
    }
    event.preventDefault();
  }

  return (
    <section aria-label="Chapters" className="flex h-full min-h-0 flex-col text-ink">
      <div className="flex shrink-0 items-center justify-between py-2 pr-2 pl-4 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:bg-raised">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Chapters</h2>
          <p className="truncate text-xs text-ink-soft tabular-nums">{counted(bookWords, "word")}</p>
        </div>
        {onOpenOutline && (
          <Button variant="quiet" size="sm" className="ml-auto h-8! px-2! text-sm! touch:h-11!" onClick={onOpenOutline}>
            <ListTree aria-hidden="true" size={18} strokeWidth={1.75} />Outline
          </Button>
        )}
        <Menu
          label="Add"
          trigger={<span className="flex h-8 items-center gap-1.5 px-2 text-sm font-medium"><Plus aria-hidden="true" size={18} strokeWidth={1.75} />Add</span>}
          items={[
            { label: "Chapter", onSelect: addChapter },
            { label: "Scene", disabled: !currentChapter, onSelect: () => add("scene", "body", currentChapter) },
            { label: "Part", onSelect: () => add("part", "body", null) },
            { label: "Act", onSelect: () => add("act", "body", null) },
            { label: "Front page", onSelect: () => add("page", "front", null) },
            { label: "Back page", onSelect: () => add("page", "back", null) },
          ]}
        />
      </div>
      <p id={helpId} className="sr-only">
        Enter opens a row, Left and Right fold and unfold it, and F2 renames it. To move a row, press Space, use the arrow keys, then press Space again. Escape cancels.
      </p>
      <p role="status" className="sr-only">{status}</p>
      <DndContext {...context}>
        {/* Right to left puts the scrollbar on the far side, so the bars can touch the page. */}
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [direction:rtl]">
          <div
            ref={list}
            role="tree"
            aria-label="Chapters"
            aria-describedby={helpId}
            className="[direction:ltr]"
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
            onFocus={(event) => {
              const id = event.target.closest("[data-row]")?.getAttribute("data-row");
              if (id) setFocusId(id);
            }}
          >
            <SortableContext items={ids} strategy={noStrategy}>
              {rows.map((row) => (
                <OutlineItem
                  key={row.id}
                  row={row}
                  status={statuses.get(row.id) ?? null}
                  open={row.id === openId}
                  tabStop={row.id === tabStop}
                  renaming={row.id === renamingId}
                  lifted={lifted.includes(row.id)}
                  line={line?.line.id === row.id ? line.line.edge : null}
                  lineDepth={line?.line.id === row.id ? line.depth : 0}
                  menuItems={menuItems}
                  onToggle={onToggle}
                  onRenamed={onRenamed}
                />
              ))}
            </SortableContext>
          </div>
          <Link
            href={`${pathname}/details#deleted-chapters`}
            className="mt-6 mb-16 flex min-h-9 items-center gap-2 px-4 text-sm text-ink-soft [direction:ltr] -outline-offset-2 hover:text-ink touch:min-h-11"
          >
            <Trash2 aria-hidden="true" size={16} strokeWidth={1.75} />Deleted chapters
          </Link>
        </div>
        {dragged && <DragLabel {...dragged} />}
      </DndContext>
      {moving && (
        <MoveDialog
          key={moving.id} row={moving} name={spokenName(moving)} targets={targetsFor(plan, moving.id)}
          onClose={() => endMove(moving.id)}
          onMove={(place) => {
            moveFromMenu(moving.id, place);
            endMove(moving.id);
          }}
        />
      )}
    </section>
  );
}

const shorten = (text: string) => (text.length > 36 ? `${text.slice(0, 35).trimEnd()}…` : text);
