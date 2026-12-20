// The outline as rows on the screen: what is visible, where a dragged row would land and where the menu may move it.
import {
  fullOutline, INDENT, placeOf, plotLabel, project, sectionId, shownStatus, spokenName, spokenPlace, type Landing, type OutlineNode,
  type OutlineRow, type OutlineTotals, type Place,
} from "@/lib/outline";
import { canPlace, childrenOf, holdsChapters } from "@/lib/tree";
import type { NodeKind, NodeStatus, TreeNode } from "@/lib/types";

/** `expanded` also counts plot points. Their `index` counts plot points only, as a move does. */
export interface PlanRow extends OutlineRow, OutlineTotals {
  kind: NodeKind;
  status: NodeStatus;
  description: string;
  notes: string;
  /** what a plot point belongs to, null for the whole book; null for every other kind */
  home: string | null;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Acts, parts, chapters, scenes and plot points in reading order, the plot points of each item right below it. With
 * `only`, the items with that status and whatever they sit in, collapsed or not.
 */
export function planRows(tree: TreeNode[], collapsed = NONE, only: NodeStatus | null = null): PlanRow[] {
  const full = fullOutline(tree);
  const all: PlanRow[] = [];
  const walk = (nodes: OutlineNode[], plots: TreeNode[], parent: OutlineNode | null) => {
    plots.forEach((plot, index) => all.push({
      id: plot.id, kind: "plot", section: "body", parentId: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0,
      title: plot.title.trim(), label: plotLabel(plot), number: null, words: 0, bar: null, index, childCount: 0, expanded: null,
      position: index + 1, setSize: plots.length, chapters: 0, chaptersDone: 0,
      status: shownStatus(plot), description: plot.description, notes: plot.notes, home: parent && spokenName(parent),
    }));
    for (const item of nodes) {
      const { node, children, plots: own, ...row } = item;
      const inside = children.length + own.length;
      all.push({
        ...row, expanded: inside ? !collapsed.has(row.id) : null,
        description: node.description, notes: node.notes, home: null,
      });
      walk(children, own, item);
    }
  };
  walk(full.body, full.plots, null);

  if (only) {
    const kept = new Set<string | null>();
    // Backwards, so what is inside an item comes before the item itself.
    for (const row of all.toReversed()) if (row.status === only || kept.has(row.id)) kept.add(row.id).add(row.parentId);
    return all.filter((row) => kept.has(row.id));
  }
  const hidden = new Set<string>();
  return all.filter((row) => {
    if (row.parentId && (hidden.has(row.parentId) || collapsed.has(row.parentId))) hidden.add(row.id);
    return !hidden.has(row.id);
  });
}

const isText = (row: OutlineRow) => row.kind !== "plot";
/** The chapter list has a heading above and below the body, and `project` finds the first and the last place by them. */
const heading = (section: "front" | "back"): OutlineRow => ({
  id: sectionId(section), kind: "section", section, parentId: null, depth: 0, title: "", label: "", number: null, words: 0, bar: null,
  index: 0, childCount: 0, expanded: null, position: 1, setSize: 1,
});
const lastPlot = (rows: OutlineRow[], parentId: string | null) => rows.findLast((r) => r.kind === "plot" && r.parentId === parentId);

/**
 * Where a dragged row would land among the rows on the screen. Everything but plot points moves as in the chapter list.
 * A plot point goes beside the one it is over, or into the item it is over, and each step to the left takes it out one level.
 */
export function land(rows: OutlineRow[], id: string, overId: string, offsetX: number): Landing | null {
  const active = rows.find((r) => r.id === id);
  let over = rows.find((r) => r.id === overId);
  if (!active || !over) return null;

  if (isText(active)) {
    const text = [heading("front"), ...rows.filter(isText), heading("back")];
    if (!isText(over)) over = text.find((r) => r.id === over!.parentId) ?? text[1];
    const landing = project(text, id, over.id, offsetX);
    // The line belongs below the plot points of the row it follows.
    const under = landing?.line.edge === "bottom" ? lastPlot(rows, landing.line.id) : undefined;
    return landing && under ? { ...landing, line: { id: under.id, edge: "bottom" } } : landing;
  }

  const out = Math.max(0, Math.trunc(-offsetX / INDENT));
  if (!isText(over) && !out) {
    const beside = over;
    const below = rows.indexOf(over) > rows.indexOf(active);
    const others = rows.filter((r) => r.kind === "plot" && r.parentId === beside.parentId && r.id !== id);
    return {
      ...placeOf(over), depth: over.depth,
      index: over.id === id ? active.index : others.indexOf(over) + (below ? 1 : 0),
      line: { id: over.id, edge: below ? "bottom" : "top" },
    };
  }
  const parentOf = (row: OutlineRow | undefined) => rows.find((r) => r.id === row?.parentId);
  let host = over.kind === "scene" || over.kind === "plot" ? parentOf(over) : over;
  for (let i = 0; i < out; i++) host = parentOf(host);
  const last = lastPlot(rows.filter((r) => r.id !== id), host?.id ?? null);
  const line = last ?? host;
  return {
    parentId: host?.id ?? null, section: "body", depth: host ? host.depth + 1 : 0,
    // A collapsed item hides its plot points. The server puts an index past the end at the end.
    index: last ? last.index + (last.parentId === active.parentId && last.index > active.index ? 0 : 1) : host?.expanded === false ? 10_000 : 0,
    line: line ? { id: line.id, edge: "bottom" } : { id: rows[0].id, edge: "top" },
  };
}

/** "before The Storm, in Chapter 4". Takes rows with nothing collapsed. */
export function where(all: OutlineRow[], id: string, place: Place): string {
  if (all.find((r) => r.id === id)?.kind !== "plot") return spokenPlace(all.filter(isText), id, place);
  const siblings = all.filter((r) => r.kind === "plot" && r.parentId === place.parentId && r.id !== id);
  const host = all.find((r) => r.id === place.parentId);
  const next = siblings[place.index];
  const previous = siblings.slice(0, place.index).at(-1);
  const beside = next ? `before ${next.label}, ` : previous ? `after ${previous.label}, ` : "";
  return `${beside}${host ? `in ${spokenName(host)}` : "with the plot points of the whole book"}`;
}

export interface Target {
  /** "" for the top level of the book */
  parentId: string;
  label: string;
  depth: number;
  /** what it can go after, without the row itself */
  siblings: { id: string; label: string }[];
}

/** Every place a row may be moved to. Takes rows with nothing collapsed. */
export function targetsFor(all: PlanRow[], id: string): Target[] {
  const row = all.find((r) => r.id === id);
  if (!row) return [];
  const siblings = (parentId: string | null) => all
    .filter((r) => r.parentId === parentId && r.id !== id && isText(r) === isText(row))
    .map((r) => ({ id: r.id, label: spokenName(r) }));
  const top = { parentId: "", label: row.kind === "plot" ? "The whole book" : "Top level of the book", depth: 0, siblings: siblings(null) };
  return [
    ...(canPlace(row.kind, null, "body") ? [top] : []),
    ...all.filter((r) => canPlace(row.kind, r.kind, "body"))
      .map((r) => ({ parentId: r.id, label: spokenName(r), depth: r.depth, siblings: siblings(r.id) })),
  ];
}

/** "3 of 12 chapters done" */
export const doneOf = ({ chapters, chaptersDone }: OutlineTotals) =>
  `${chaptersDone} of ${chapters} ${chapters === 1 ? "chapter" : "chapters"} done`;

/** What can be added inside an item. */
export const insideKinds = (kind: NodeKind): NodeKind[] =>
  holdsChapters(kind) ? ["chapter", "plot"] : kind === "chapter" ? ["scene", "plot"] : [];

/** Where a new item goes that is added below a row of the same kind. */
export const below = (row: OutlineRow): Place => ({ ...placeOf(row), index: row.index + 1 });

export const isEmpty = (tree: TreeNode[]) => !childrenOf(tree, null, "body").length && !tree.some((n) => n.kind === "plot");
