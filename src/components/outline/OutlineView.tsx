"use client";

import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import {
  useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from "react";
import { DragLabel } from "@/components/chapters/DragLabel";
import { counted } from "@/components/chapters/OutlineItem";
import { STATUS } from "@/components/chapters/status";
import { useRowDrag } from "@/components/chapters/useRowDrag";
import { Button, Menu, SaveStatus, Select, type MenuItem } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { TreeQueue } from "@/components/workspace/tree-queue";
import { newChapterParent } from "@/components/workspace/tree-updates";
import { placeOf, samePlace, spokenName, type Place } from "@/lib/outline";
import { NODE_STATUSES, TEXT_KINDS, type NodeKind, type NodeStatus, type Project, type TreeNode } from "@/lib/types";
import { readCollapsed, writeCollapsed } from "./collapsed";
import { MoveDialog } from "./MoveDialog";
import { PlanItem, type PlanCommands } from "./PlanItem";
import { below, doneOf, insideKinds, isEmpty, land, planRows, targetsFor, where, type PlanRow } from "./rows";
import { textOf, type TextField } from "./text";
import { useLiveNodes } from "./useLiveNodes";
import { NOUN, useOutlineChanges } from "./useOutlineChanges";

interface OutlineViewProps {
  project: Project;
  nodes: TreeNode[];
  queue: TreeQueue;
  onOpenText(nodeId: string): void;
  onClose(): void;
}

const noStrategy = () => null;

/** The whole book as a plan. It scrolls with whatever it is put in. */
export function OutlineView({ project, nodes: saved, queue, onOpenText, onClose }: OutlineViewProps) {
  const nodes = useLiveNodes(saved);
  const [text] = useState(() => textOf(queue, project.id));
  const save = useSyncExternalStore(text.subscribe, text.getSaveInfo);
  const changes = useOutlineChanges(project.id, queue, text);

  const [collapsed, setCollapsed] = useState(() => readCollapsed(project.id));
  const [only, setOnly] = useState<NodeStatus | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReadonlyMap<string, TextField>>(new Map());
  const [movingId, setMovingId] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const helpId = useId();

  const all = useMemo(() => planRows(nodes), [nodes]);
  const rows = useMemo(() => planRows(nodes, collapsed, only), [nodes, collapsed, only]);
  const idKey = rows.map((row) => row.id).join("\n");
  const ids = useMemo(() => idKey.split("\n"), [idKey]);
  const totals = useMemo(() => {
    const chapters = all.filter((row) => row.kind === "chapter");
    return {
      words: nodes.reduce((sum, node) => sum + node.wordCount, 0),
      chapters: chapters.length, chaptersDone: chapters.filter((row) => row.status === "done").length,
    };
  }, [all, nodes]);
  const find = (id: string | null) => all.find((row) => row.id === id);
  const nameOf = (id: string) => {
    const row = find(id);
    return row ? spokenName(row) : "";
  };

  // ---- Saving ----
  /** A title still being typed counts as done, as when the field is left. */
  const endTitle = () => {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && list.current?.contains(field)) field.blur();
  };
  const leave = useEffectEvent(() => {
    endTitle();
    text.flush();
  });
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    endTitle();
    void text.saveByHand().catch(() => {});
  });
  useEffect(() => {
    void text.sendWaiting().catch(() => {});
    const stopped = new AbortController();
    const { signal } = stopped;
    window.addEventListener("pagehide", () => leave(), { signal });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); }, { signal });
    window.addEventListener("keydown", (event) => onKey(event), { signal, capture: true });
    return () => {
      stopped.abort();
      text.flush();
    };
  }, [text]);
  const failed = save.phase === "failed";
  useEffect(() => {
    if (!failed) return;
    // Only while saving fails: the text would otherwise stay in this browser without a word.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [failed]);

  // ---- Rows ----
  function collapse(next: ReadonlySet<string>) {
    setCollapsed(next);
    writeCollapsed(project.id, next);
  }
  /** Opens an item and everything around it. */
  function reveal(id: string | null) {
    const around = new Set<string>();
    for (let row = find(id); row; row = find(row.parentId)) around.add(row.id);
    if ([...around].some((inside) => collapsed.has(inside))) collapse(new Set([...collapsed].filter((c) => !around.has(c))));
  }
  function focusTitle(id: string | undefined) {
    const title = id && list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] [data-title]`);
    (title || heading.current)?.focus();
  }

  function add(kind: NodeKind, place: Partial<Place> = {}) {
    setOnly(null);
    reveal(place.parentId ?? null);
    changes.create(kind, place, (node) => setRenamingId(node.id));
  }
  function move(id: string, place: Place | null) {
    const row = find(id);
    if (!row || !place || samePlace(place, placeOf(row))) return;
    reveal(place.parentId);
    changes.move(id, `"${row.label}"`, { parentId: place.parentId, section: "body", index: place.index });
  }
  const { context, dragged, lifted, landing, moved } = useRowDrag({
    rows, all, list, onStart: () => setRenamingId(null), onDrop: move,
    land: (id, over, offset) => land(rows, id, over, offset),
    where: (id, place) => where(all, id, place),
  });

  function remove(row: PlanRow) {
    const at = rows.findIndex((r) => r.id === row.id);
    const after = rows.slice(at + 1).find((r) => r.depth <= row.depth);
    focusTitle((after ?? rows[at - 1])?.id);
    void changes.remove(row.id, `"${row.label}"`);
  }

  function menuFor(id: string): MenuItem[] {
    const row = find(id);
    if (!row) return [];
    const { kind } = row;
    return [
      ...(TEXT_KINDS.includes(kind) ? [{ label: "Open the text", onSelect: () => onOpenText(id) }] : []),
      { label: "Rename", onSelect: () => setRenamingId(id) },
      ...insideKinds(kind).map((inside) => ({ label: `Add ${NOUN[inside]}`, onSelect: () => add(inside, { parentId: id }) })),
      { label: `Add ${NOUN[kind]} below`, onSelect: () => add(kind, below(row)) },
      ...(kind === "chapter" ? [{ label: "Duplicate", onSelect: () => void changes.duplicate(id, `"${row.label}"`) }] : []),
      { label: "Move to…", onSelect: () => setMovingId(id) },
      { label: "Delete", danger: true, onSelect: () => remove(row) },
    ];
  }

  const latest = useRef<Omit<PlanCommands, "rename"> | null>(null);
  useLayoutEffect(() => {
    latest.current = {
      toggle(id) {
        const next = new Set(collapsed);
        if (!next.delete(id)) next.add(id);
        collapse(next);
      },
      renamed(id, title, byKey) {
        setRenamingId((was) => (was === id ? null : was));
        const next = title?.trim();
        if (next !== undefined && next !== find(id)?.title) changes.edit(id, { title: next }, `The title "${next}" was not saved.`);
        // The title comes back in place of its field only after this.
        if (byKey) requestAnimationFrame(() => focusTitle(id));
      },
      status(id, status) {
        // The item is about to leave the list, with the focus in it.
        if (only && status !== only) focusTitle(rows[rows.findIndex((row) => row.id === id) + 1]?.id);
        changes.edit(id, { status }, `The status of "${find(id)?.label}" was not saved.`);
      },
      details(id, field) {
        const next = new Map(editing);
        if (field) next.set(id, field);
        else next.delete(id);
        setEditing(next);
      },
      open: onOpenText,
      menu: menuFor,
    };
  });
  // Every row keeps these, so a parent passing new callbacks does not draw the rows again.
  const [commands] = useState<PlanCommands>(() => ({
    toggle: (id) => latest.current?.toggle(id),
    rename: setRenamingId,
    renamed: (id, title, byKey) => latest.current?.renamed(id, title, byKey),
    status: (id, status) => latest.current?.status(id, status),
    details: (id, field) => latest.current?.details(id, field),
    open: (id) => latest.current?.open(id),
    menu: (id) => latest.current?.menu(id) ?? [],
  }));

  const empty = isEmpty(nodes);
  const moving = find(movingId);

  return (
    <section aria-labelledby={`${helpId}-title`} className="@container mx-auto w-full max-w-[64rem] px-4 pb-24 text-ink md:px-8">
      <header className="z-20 bg-page pt-4 pb-2 md:sticky md:top-0 short:static">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 ref={heading} tabIndex={-1} id={`${helpId}-title`} className="font-serif text-2xl outline-none">Outline</h2>
          <div className="ml-auto flex items-center gap-1">
            <Menu
              label="Add to the outline"
              trigger={<span className="flex h-9 items-center gap-1.5 px-2.5 text-sm font-medium touch:h-11"><Plus aria-hidden="true" size={18} strokeWidth={1.75} />Add</span>}
              items={[
                { label: "Act", onSelect: () => add("act") },
                { label: "Part", onSelect: () => add("part") },
                { label: "Chapter", onSelect: () => add("chapter", { parentId: newChapterParent(nodes, null) }) },
                { label: "Plot point", onSelect: () => add("plot") },
              ]}
            />
            <Button variant="quiet" onClick={onClose}>Back to the text</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {!empty && <p className="text-sm text-ink-soft tabular-nums">{doneOf(totals)}, {counted(totals.words, "word")} in the book</p>}
          {/* Where there is little room, the bar above the page says the same. */}
          <SaveStatus info={save} className={cx("@max-2xl:sr-only", failed ? "order-last basis-full" : "flex-1 basis-40")} />
          {!empty && (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              <Button variant="quiet" size="sm" disabled={!!only} onClick={() => collapse(new Set(all.filter((row) => row.expanded !== null).map((row) => row.id)))}>
                Collapse all
              </Button>
              <Button variant="quiet" size="sm" disabled={!!only} onClick={() => collapse(new Set())}>Expand all</Button>
              <Select
                aria-label="Show items by status" value={only ?? ""} className="min-w-40"
                onChange={(event) => setOnly((event.target.value || null) as NodeStatus | null)}
              >
                <option value="">Every status</option>
                {NODE_STATUSES.map((status) => <option key={status} value={status}>{STATUS[status].label}</option>)}
              </Select>
            </div>
          )}
        </div>
      </header>

      <p id={helpId} className="sr-only">
        Press Space to pick the item up, use the arrow keys to choose its place, then press Space again. Escape cancels.
      </p>
      <p role="status" className="sr-only">{said}</p>

      {empty ? (
        <div className="flex max-w-[52ch] flex-col items-start gap-5 py-12">
          <p className="font-serif text-lg leading-relaxed text-pretty">
            Plan the whole book in one place: its acts, parts, chapters and scenes, and the plot points that hold them together.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => add("chapter")}>Add the first chapter</Button>
            <Button variant="outline" onClick={() => add("act")}>Add an act</Button>
            <Button variant="outline" onClick={() => add("plot")}>Add a plot point</Button>
          </div>
        </div>
      ) : (
        <>
          {only && (
            <p className="py-2 text-sm text-ink-soft">
              {rows.length
                ? `Showing only what is marked ${STATUS[only].label}, with what it belongs to. Show every status to drag items.`
                : `Nothing is marked ${STATUS[only].label}.`}
            </p>
          )}
          <DndContext {...context}>
            <SortableContext items={ids} strategy={noStrategy}>
              <ol ref={list} role="list" aria-label="Outline of the book" className="pt-2">
                {rows.map((row) => (
                  <PlanItem
                    key={row.id}
                    row={row} text={text} commands={commands} helpId={helpId} filtered={only !== null}
                    renaming={row.id === renamingId}
                    editing={editing.get(row.id) ?? null}
                    lifted={lifted.includes(row.id)}
                    line={landing?.line.id === row.id ? landing.line.edge : null}
                    lineDepth={landing?.line.id === row.id ? landing.depth : 0}
                  />
                ))}
              </ol>
            </SortableContext>
            {dragged && <DragLabel {...dragged} />}
          </DndContext>
        </>
      )}

      {moving && (
        <MoveDialog
          key={moving.id} row={moving} name={nameOf(moving.id)} targets={targetsFor(all, moving.id)}
          onClose={() => setMovingId(null)}
          onMove={(place) => {
            setMovingId(null);
            move(moving.id, place);
            setSaid(moved(moving.id, place));
            requestAnimationFrame(() => focusTitle(moving.id));
          }}
        />
      )}
    </section>
  );
}
