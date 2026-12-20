"use client";

import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors,
  type DragEndEvent, type DragMoveEvent, type DragOverEvent, type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { Ellipsis, Plus } from "lucide-react";
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type MouseEvent, type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Menu } from "@/components/ui";
import {
  blockOf, hasLeft, INDENT, leafScale, outline, placeOf, project, REFUSAL, samePlace, sectionId, spokenName, spokenPlace, steadyScale, step,
  type Landing, type OutlineRow, type Place,
} from "@/lib/outline";
import type { NodeKind, Section, TreeNode } from "@/lib/types";
import { OutlineItem } from "./OutlineItem";

interface ChapterEdgeProps {
  tree: TreeNode[];
  activeId: string | null;
  onOpen(id: string): void;
  /** Without an index the new row goes last. */
  onCreate(input: { kind: NodeKind; section: Section; parentId: string | null; index?: number }): void;
  onRename(id: string, title: string): void;
  onMove(id: string, place: Place): void;
  onDuplicate(id: string): void;
  onDelete(id: string): void;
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

export function ChapterEdge({ tree, activeId, onOpen, onCreate, onRename, onMove, onDuplicate, onDelete }: ChapterEdgeProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [focusId, setFocusId] = useState(activeId);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; landing: Landing | null; home: Element } | null>(null);
  const [status, setStatus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const expected = useRef<Expected | null>(null);
  const landing = useRef<Landing | null>(null);
  const left = useRef(false);
  const typed = useRef({ text: "", at: 0 });
  const latest = useRef<{
    toggle(id: string): void;
    renamed(id: string, title: string | null, byKey: boolean): void;
    nextStop: KeyboardCoordinateGetter;
  } | null>(null);
  const dndId = useId();
  const helpId = useId();

  const all = useMemo(() => outline(tree), [tree]);
  const [heldScale, setHeldScale] = useState(() => leafScale(all));
  const scale = steadyScale(heldScale, leafScale(all));
  if (scale !== heldScale) setHeldScale(scale);
  const rows = useMemo(() => outline(tree, collapsed, scale), [tree, collapsed, scale]);
  // Same ids, same array: otherwise every word count would re-render every sortable row.
  const idKey = rows.map((row) => row.id).join("\n");
  const ids = useMemo(() => idKey.split("\n"), [idKey]);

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
    if (activeId) rowElement(list.current, activeId)?.scrollIntoView({ block: "nearest" });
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
    setRenamingId(born.id);
    setFocusId(born.id);
  }, [tree]);

  const active = all.find((row) => row.id === activeId);
  const currentChapter = active?.kind === "scene" ? active.parentId : active?.kind === "chapter" ? active.id : null;
  function addChapter() {
    const part = [activeId, ...ancestors(activeId)].find((id) => all.find((row) => row.id === id)?.kind === "part");
    const last = all.filter((row) => row.depth === 0 && row.section === "body").at(-1);
    add("chapter", "body", part ?? (last?.kind === "part" ? last.id : null));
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
  const named = (id: string) => {
    const row = all.find((r) => r.id === id);
    return row ? spokenName(row) : "";
  };
  /** "Chapter 4, The Lighthouse, is now before The Storm." or "Chapter 4 is now before The Storm." */
  const say = (id: string, what: string) => `${named(id)}${named(id).includes(", ") ? "," : ""} ${what}.`;
  const moved = (id: string, place: Place) => say(id, `is now ${spokenPlace(all, id, place)}`);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
      coordinateGetter: useCallback<KeyboardCoordinateGetter>((event, args) => latest.current?.nextStop(event, args), []),
    }),
  );
  /** Each arrow press goes to the next place the row may land, skipping rows that would change nothing. */
  const nextStop: KeyboardCoordinateGetter = (event, { active: id, currentCoordinates: at, context }) => {
    const from = context.droppableRects.get(id);
    const over = context.over?.id ?? id;
    if (!from) return;
    const sideways = { ArrowLeft: -INDENT, ArrowRight: INDENT }[event.code];
    const down = { ArrowUp: -1, ArrowDown: 1 }[event.code];
    if (!sideways && !down) return;
    event.preventDefault();
    const offset = at.x - from.left;
    const now = project(rows, String(id), String(over), offset);
    if (sideways) {
      const next = project(rows, String(id), String(over), offset + sideways);
      return next && !samePlace(next, now) ? { x: at.x + sideways, y: at.y } : undefined;
    }
    for (let i = ids.indexOf(String(over)) + down!; ids[i]; i += down!) {
      const next = project(rows, String(id), ids[i], offset);
      const rect = context.droppableRects.get(ids[i]);
      if (next && rect && !samePlace(next, now)) return { x: at.x, y: rect.top + (rect.height - from.height) / 2 };
    }
  };

  const landingFor = (id: string, over: string | undefined, offset: number) => {
    const start = all.find((r) => r.id === id);
    const next = over ? project(rows, id, over, offset) : undefined;
    if (start) left.current = hasLeft(left.current, placeOf(start), next);
    return (landing.current = next ?? null);
  };
  // The drag begins here and not in onDragStart: a release right after the start reports no end, which would leave it stuck.
  function dragOver({ active: { id }, over, delta }: DragOverEvent) {
    const next = landingFor(String(id), over?.id.toString(), delta.x);
    // A drawer is a modal dialog: anything outside it would be hidden behind it.
    setDrag({ id: String(id), landing: next, home: list.current?.closest("dialog") ?? document.body });
  }
  function dragMove({ active: { id }, over, delta }: DragMoveEvent) {
    const next = landingFor(String(id), over?.id.toString(), delta.x);
    setDrag((was) => was && (samePlace(was.landing, next) && was.landing?.line.id === next?.line.id ? was : { ...was, landing: next }));
  }
  function drop({ active: { id }, collisions, over, delta }: DragEndEvent) {
    setDrag(null);
    // `over` is one render behind the pointer; the collisions are not, which matters for a quick flick.
    move(String(id), landingFor(String(id), (collisions?.[0]?.id ?? over?.id)?.toString(), delta.x));
  }
  const unmoved = (id: string) => {
    const row = all.find((r) => r.id === id);
    return !!row && samePlace(landing.current, placeOf(row));
  };
  const refusal = (id: string) => {
    const kind = all.find((r) => r.id === id)?.kind;
    return kind && kind !== "section" ? REFUSAL[kind] : "";
  };
  const sayLanding = (id: string) => {
    if (!left.current) return undefined;
    if (!landing.current) return refusal(id);
    return say(id, unmoved(id) ? "is where it started" : `will go ${spokenPlace(all, id, landing.current)}`);
  };

  const lifted = drag ? blockOf(rows, drag.id).map((row) => row.id) : [];
  const dragged = drag && rows.find((row) => row.id === drag.id);
  const line = drag?.landing && dragged && !samePlace(drag.landing, placeOf(dragged)) ? drag.landing : null;

  // ---- Rows ----
  function menuFor(row: OutlineRow) {
    const { id, kind, section } = row;
    const parentId = placeOf(row).parentId;
    const parts = kind === "chapter" ? all.filter((r) => r.kind === "part" && r.id !== parentId) : [];
    const below = row.index + 1;
    const up = step(all, id, -1);
    const down = step(all, id, 1);
    const otherSection = section === "front" ? "back" : "front";
    const items = [
      { label: "Rename", onSelect: () => setRenamingId(id) },
      ...(kind === "part" ? [{ label: "Add chapter", onSelect: () => add("chapter", "body", id) }] : []),
      ...(kind === "chapter" ? [
        { label: "Add scene", onSelect: () => add("scene", "body", id) },
        { label: "Add chapter below", onSelect: () => add("chapter", "body", parentId, below) },
      ] : []),
      ...(kind === "scene" ? [{ label: "Add scene below", onSelect: () => add("scene", "body", parentId, below) }] : []),
      ...(kind === "page" ? [{ label: "Add page below", onSelect: () => add("page", section, null, below) }] : []),
      { label: "Duplicate", onSelect: () => { expected.current = null; onDuplicate(id); focusRow(id); } },
      { label: "Move up", disabled: !up, onSelect: () => moveFromMenu(id, up) },
      { label: "Move down", disabled: !down, onSelect: () => moveFromMenu(id, down) },
      ...parts.map((part) => ({
        label: `Move into ${shorten(spokenName(part))}`,
        onSelect: () => moveFromMenu(id, { parentId: part.id, section: "body", index: part.childCount }),
      })),
      ...(kind === "chapter" && parentId ? [{
        label: "Move out of part",
        onSelect: () => moveFromMenu(id, { parentId: null, section: "body", index: all.find((r) => r.id === parentId)!.index + 1 }),
      }] : []),
      ...(kind === "page" ? [{
        label: `Move to ${otherSection} matter`,
        onSelect: () => moveFromMenu(id, {
          parentId: null, section: otherSection, index: all.find((r) => r.id === sectionId(otherSection))!.childCount,
        }),
      }] : []),
      { label: "Delete", danger: true, onSelect: () => remove(id) },
    ];
    return (
      <Menu
        label={`Actions for ${spokenName(row)}`}
        trigger={<span className="flex size-7 items-center justify-center max-md:size-11"><Ellipsis aria-hidden="true" size={18} strokeWidth={1.75} /></span>}
        items={items}
      />
    );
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
    const next = title?.trim();
    if (next !== undefined && next !== all.find((row) => row.id === id)?.title) onRename(id, next);
    if (byKey) focusRow(id);
  };
  const activate = (row: OutlineRow) => {
    if (row.kind !== "section") onOpen(row.id);
    else if (row.expanded !== null) toggle(row.id);
  };

  // Rows and sensors hold on to one function each, so a parent passing new callbacks does not re-render them.
  useLayoutEffect(() => { latest.current = { toggle, renamed, nextStop }; });
  const onToggle = useCallback((id: string) => latest.current?.toggle(id), []);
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
  function onPointerOver(event: PointerEvent) {
    if (event.pointerType === "mouse") setHoverId((event.target as Element).closest("[data-row]")?.getAttribute("data-row") ?? null);
  }

  function onKeyDown(event: KeyboardEvent) {
    const row = rowFrom(event);
    if (!row || drag || event.metaKey || event.ctrlKey || event.altKey) return;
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
      <div className="flex shrink-0 items-center justify-between py-2 pr-2 pl-4">
        <h2 className="text-sm font-semibold">Chapters</h2>
        <Menu
          label="Add"
          trigger={<span className="flex h-8 items-center gap-1.5 px-2 text-sm font-medium"><Plus aria-hidden="true" size={18} strokeWidth={1.75} />Add</span>}
          items={[
            { label: "Chapter", onSelect: addChapter },
            { label: "Scene", disabled: !currentChapter, onSelect: () => add("scene", "body", currentChapter) },
            { label: "Part", onSelect: () => add("part", "body", null) },
            { label: "Front page", onSelect: () => add("page", "front", null) },
            { label: "Back page", onSelect: () => add("page", "back", null) },
          ]}
        />
      </div>
      <p id={helpId} className="sr-only">
        Enter opens a row, Left and Right fold and unfold it, and F2 renames it. To move a row, press Space, use the arrow keys, then press Space again. Escape cancels.
      </p>
      <p role="status" className="sr-only">{status}</p>
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        autoScroll={{ threshold: { x: 0, y: 0.15 } }}
        accessibility={{
          announcements: {
            onDragStart: ({ active: { id } }) => `Picked up ${named(String(id))}.`,
            onDragMove: ({ active: { id } }) => sayLanding(String(id)),
            onDragOver: ({ active: { id } }) => sayLanding(String(id)),
            onDragEnd: ({ active: { id } }) =>
              landing.current && !unmoved(String(id)) ? moved(String(id), landing.current) : say(String(id), "stayed where it was"),
            onDragCancel: ({ active: { id } }) => say(String(id), "stayed where it was"),
          },
        }}
        onDragStart={() => {
          landing.current = null;
          left.current = false;
          setRenamingId(null);
        }}
        onDragMove={dragMove}
        onDragOver={dragOver}
        onDragEnd={drop}
        onDragCancel={() => setDrag(null)}
      >
        {/* Right to left puts the scrollbar on the far side, so the bars can touch the page. */}
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [direction:rtl]">
          <div
            ref={list}
            role="tree"
            aria-label="Chapters"
            aria-describedby={helpId}
            className="pb-16 [direction:ltr]"
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
            onPointerDown={(event) => {
              // Safari does not focus a clicked button, and the menu stays mounted only on the focused or hovered row.
              const id = (event.target as Element).closest("[data-row]")?.getAttribute("data-row");
              if (id) setFocusId(id);
            }}
            onPointerOver={onPointerOver}
            onPointerLeave={() => setHoverId(null)}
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
                  open={row.id === openId}
                  tabStop={row.id === tabStop}
                  renaming={row.id === renamingId}
                  lifted={lifted.includes(row.id)}
                  line={line?.line.id === row.id ? line.line.edge : null}
                  lineDepth={line?.line.id === row.id ? line.depth : 0}
                  menu={
                    row.kind !== "section" && row.id !== renamingId && (row.id === hoverId || row.id === openId || row.id === focusId)
                      ? menuFor(row) : null
                  }
                  onToggle={onToggle}
                  onRenamed={onRenamed}
                />
              ))}
            </SortableContext>
          </div>
        </div>
        {drag && dragged && createPortal(
          <DragOverlay dropAnimation={null}>
            <div className="relative mr-11 flex h-full items-center rounded-sm bg-raised px-3 font-serif text-[0.9375rem] text-ink shadow-float">
              <span className="truncate">{dragged.label}</span>
              {!drag.landing && (
                <span className="absolute top-full left-0 mt-1 rounded-sm bg-raised px-3 py-1.5 font-sans text-xs text-danger shadow-float">
                  {refusal(drag.id)}
                </span>
              )}
            </div>
          </DragOverlay>,
          drag.home,
        )}
      </DndContext>
    </section>
  );
}

const shorten = (text: string) => (text.length > 36 ? `${text.slice(0, 35).trimEnd()}…` : text);
