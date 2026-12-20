"use client";

import {
  closestCenter, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors,
  type DndContextProps, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { blockOf, hasLeft, INDENT, placeOf, REFUSAL, samePlace, spokenName, type Landing, type OutlineRow, type Place } from "@/lib/outline";

interface RowDragOptions {
  /** the rows on the screen */
  rows: OutlineRow[];
  /** every row, with nothing collapsed */
  all: OutlineRow[];
  list: RefObject<HTMLElement | null>;
  /** Where the row would go, `offsetX` px to the side, or null when it can't go there. Must use the rows on the screen. */
  land(id: string, overId: string, offsetX: number): Landing | null;
  /** "before The Storm" */
  where(id: string, place: Place): string;
  onStart(): void;
  onDrop(id: string, place: Place | null): void;
}

/** Dragging rows by mouse, long press or keyboard, for the chapter list and the outline. */
export function useRowDrag({ rows, all, list, land, where, onStart, onDrop }: RowDragOptions) {
  const [drag, setDrag] = useState<{ id: string; landing: Landing | null; home: Element } | null>(null);
  const landing = useRef<Landing | null>(null);
  const left = useRef(false);
  const latest = useRef<KeyboardCoordinateGetter | null>(null);
  const dndId = useId();

  const named = (id: string) => {
    const row = all.find((r) => r.id === id);
    return row ? spokenName(row) : "";
  };
  /** "Chapter 4, The Lighthouse, is now before The Storm." or "Chapter 4 is now before The Storm." */
  const say = (id: string, what: string) => `${named(id)}${named(id).includes(", ") ? "," : ""} ${what}.`;
  const moved = (id: string, place: Place) => say(id, `is now ${where(id, place)}`);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
      coordinateGetter: useCallback<KeyboardCoordinateGetter>((event, args) => latest.current?.(event, args), []),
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
    const now = land(String(id), String(over), offset);
    if (sideways) {
      const next = land(String(id), String(over), offset + sideways);
      return next && !samePlace(next, now) ? { x: at.x + sideways, y: at.y } : undefined;
    }
    for (let i = rows.findIndex((row) => row.id === String(over)) + down!; rows[i]; i += down!) {
      const next = land(String(id), rows[i].id, offset);
      const rect = context.droppableRects.get(rows[i].id);
      if (next && rect && !samePlace(next, now)) return { x: at.x, y: rect.top + (rect.height - from.height) / 2 };
    }
  };
  // The sensors hold on to one function, so a parent passing new callbacks does not re-render the rows.
  useLayoutEffect(() => { latest.current = nextStop; });

  const landingFor = (id: string, over: string | undefined, offset: number) => {
    const start = all.find((r) => r.id === id);
    const next = over ? land(id, over, offset) : undefined;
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
    onDrop(String(id), landingFor(String(id), (collisions?.[0]?.id ?? over?.id)?.toString(), delta.x));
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
    return say(id, unmoved(id) ? "is where it started" : `will go ${where(id, landing.current)}`);
  };

  const dragged = (drag && rows.find((row) => row.id === drag.id)) || null;
  const context: DndContextProps = {
    id: dndId,
    sensors,
    collisionDetection: closestCenter,
    autoScroll: { threshold: { x: 0, y: 0.15 } },
    accessibility: {
      announcements: {
        onDragStart: ({ active: { id } }) => `Picked up ${named(String(id))}.`,
        onDragMove: ({ active: { id } }) => sayLanding(String(id)),
        onDragOver: ({ active: { id } }) => sayLanding(String(id)),
        onDragEnd: ({ active: { id } }) =>
          landing.current && !unmoved(String(id)) ? moved(String(id), landing.current) : say(String(id), "stayed where it was"),
        onDragCancel: ({ active: { id } }) => say(String(id), "stayed where it was"),
      },
    },
    onDragStart: () => {
      landing.current = null;
      left.current = false;
      onStart();
    },
    onDragMove: dragMove,
    onDragOver: dragOver,
    onDragEnd: drop,
    onDragCancel: () => setDrag(null),
  };

  return {
    context,
    /** the row being dragged, with the dialog or body its floating label belongs in */
    dragged: drag && dragged ? { row: dragged, home: drag.home, refusal: drag.landing ? null : refusal(drag.id) } : null,
    /** the dragged row and everything inside it */
    lifted: drag ? blockOf(rows, drag.id).map((row) => row.id) : [],
    /** where to draw the line, when the row would really move */
    landing: drag?.landing && dragged && !samePlace(drag.landing, placeOf(dragged)) ? drag.landing : null,
    moved,
  };
}
