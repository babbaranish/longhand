// The chapter edge as rows: what is visible, how long each bar is, and where a dragged row would land. Also the full
// outline, which adds plot points, status and totals to the same rows.
import { canPlace, childrenOf, holdsChapters, plotsOf } from "./tree";
import type { NodeKind, NodeStatus, Section, TreeNode } from "./types";

/** Horizontal travel, in px, that moves a dragged row one level in or out. */
export const INDENT = 16;
/** A chapter with even one word must still be visible. */
const MIN_BAR = 0.15;

export interface OutlineRow {
  /** the node id, or "section:front" and "section:back" for the two headings */
  id: string;
  kind: NodeKind | "section";
  section: Section;
  /** the row above it in the hierarchy; pages sit under their section heading */
  parentId: string | null;
  depth: number;
  title: string;
  /** the title, or "Chapter 4" when untitled */
  label: string;
  /** acts, parts and chapters each count across the book, scenes within their chapter */
  number: number | null;
  /** includes everything inside */
  words: number;
  /** 0 to 1 against a typical long chapter, in steps of 0.01 so typing rarely changes another row; null means no bar */
  bar: number | null;
  /** place among its siblings, the same index `onMove` takes */
  index: number;
  childCount: number;
  /** null when there is nothing inside */
  expanded: boolean | null;
  /** 1-based place and size of its level, as a tree item reports them */
  position: number;
  setSize: number;
}

export interface Place {
  parentId: string | null;
  section: Section;
  /** counted without the moved row */
  index: number;
}

export interface Landing extends Place {
  depth: number;
  /** where to draw the line */
  line: { id: string; edge: "top" | "bottom" };
}

export const sectionId = (section: "front" | "back") => `section:${section}`;

const FALLBACK: Record<NodeKind, string> = {
  act: "Act", part: "Part", chapter: "Chapter", scene: "Scene", page: "Untitled page", plot: "Untitled plot point",
};

/**
 * The words that fill a leaf's whole width: a typical long chapter, so one enormous chapter does not flatten the rest.
 * With fewer than five written chapters nothing is typical yet, so the longest fills it.
 */
export function leafScale(rows: OutlineRow[]): number {
  const written = rows.filter((r) => r.kind === "chapter" && r.words).map((r) => r.words).sort((a, b) => a - b);
  if (written.length < 5) return written.at(-1) ?? 1;
  // Rounding down keeps the longest chapter itself out of the 90th percentile, even in a short book.
  const at = (share: number) => written[Math.floor(share * (written.length - 1))];
  return Math.max(at(0.9), 1.5 * at(0.5));
}

/** Keeps the scale in use until the fresh one differs by more than a tenth, so leaves hold still while one chapter grows. */
export const steadyScale = (held: number, fresh: number) => (Math.abs(fresh - held) > held * 0.1 ? fresh : held);

/** The chapter rail, without plot points. `scale` is the words that fill a leaf; left out, it comes from the tree. */
export function outline(tree: TreeNode[], collapsed: ReadonlySet<string> = new Set(), scale?: number): OutlineRow[] {
  const all: OutlineRow[] = [];
  const numbers = { act: 0, part: 0, chapter: 0 };

  const walk = (nodes: TreeNode[], parentRow: string | null, depth: number) => {
    let words = 0;
    nodes.forEach((node, index) => {
      const children = childrenOf(tree, node.id, node.section);
      const number =
        node.kind === "page" || node.kind === "plot" ? null : node.kind === "scene" ? index + 1 : (numbers[node.kind] += 1);
      const title = node.title.trim();
      const topOfBody = parentRow === null;
      const row: OutlineRow = {
        id: node.id, kind: node.kind, section: node.section, parentId: parentRow, depth, title,
        label: title || (number === null ? FALLBACK.page : `${FALLBACK[node.kind]} ${number}`),
        number, words: 0, bar: null, index,
        childCount: children.length, expanded: children.length ? !collapsed.has(node.id) : null,
        // The two section headings share the top level with the body.
        position: index + (topOfBody ? 2 : 1), setSize: nodes.length + (topOfBody ? 2 : 0),
      };
      all.push(row);
      row.words = node.wordCount + walk(children, node.id, depth + 1);
      words += row.words;
    });
    return words;
  };

  const body = childrenOf(tree, null, "body");
  const heading = (section: "front" | "back") => {
    const id = sectionId(section);
    const pages = childrenOf(tree, null, section);
    const row: OutlineRow = {
      id, kind: "section", section, parentId: null, depth: 0, title: "",
      label: section === "front" ? "Front matter" : "Back matter",
      number: null, words: 0, bar: null, index: 0,
      childCount: pages.length, expanded: pages.length ? !collapsed.has(id) : null,
      position: section === "front" ? 1 : body.length + 2, setSize: body.length + 2,
    };
    all.push(row);
    row.words = walk(pages, id, 1);
  };
  heading("front");
  walk(body, null, 0);
  heading("back");

  const full = scale ?? leafScale(all);
  for (const row of all) {
    if (holdsChapters(row.kind) || row.kind === "section") continue;
    const share = Math.min(1, row.words / full);
    row.bar = row.words ? Math.max(MIN_BAR, Math.round(share * 100) / 100) : 0;
  }

  // Parents come first, so one pass is enough to hide everything below a collapsed row.
  const hidden = new Set<string>();
  return all.filter((row) => {
    if (row.parentId && (hidden.has(row.parentId) || collapsed.has(row.parentId))) hidden.add(row.id);
    return !hidden.has(row.id);
  });
}

/** What to show as the status: the one the writer set, else "planned" without words and "drafting" with words. */
export function shownStatus(node: Pick<TreeNode, "status" | "wordCount">, words = node.wordCount): NodeStatus {
  return node.status ?? (words ? "drafting" : "planned");
}

export interface OutlineTotals {
  /** includes everything inside */
  words: number;
  /** a chapter counts itself */
  chapters: number;
  /** chapters the writer marked as done */
  chaptersDone: number;
}

/** A row of the rail with its outline details. `bar` and `expanded` are as in a rail with nothing collapsed. */
export interface OutlineNode extends OutlineRow, OutlineTotals {
  kind: NodeKind;
  node: TreeNode;
  /** already worked out by `shownStatus`; a chapter written in its scenes is "drafting" */
  status: NodeStatus;
  /** in their own order: the index for a move counts plot points only */
  plots: TreeNode[];
  children: OutlineNode[];
}

export interface FullOutline {
  front: OutlineNode[];
  /** top level acts, parts and chapters, with everything inside them in `children` */
  body: OutlineNode[];
  back: OutlineNode[];
  /** plot points at the top level of the body */
  plots: TreeNode[];
  /** the body, without front and back matter */
  totals: OutlineTotals;
}

/** The whole outline as a tree, plot points included. Numbers, labels and places are the same as in the rail. */
export function fullOutline(tree: TreeNode[]): FullOutline {
  const rows = new Map(outline(tree).map((row) => [row.id, row]));
  const build = (parentId: string | null, section: Section): OutlineNode[] =>
    childrenOf(tree, parentId, section).map((node) => {
      const row = rows.get(node.id)!;
      const children = build(node.id, section);
      const status = shownStatus(node, row.words);
      const inside = totalsOf(children);
      const self = node.kind === "chapter" ? 1 : 0;
      return {
        ...row, kind: node.kind, node, status, children, plots: plotsOf(tree, node.id),
        chapters: inside.chapters + self,
        chaptersDone: inside.chaptersDone + (self && status === "done" ? 1 : 0),
      };
    });
  const body = build(null, "body");
  return { front: build(null, "front"), body, back: build(null, "back"), plots: plotsOf(tree, null), totals: totalsOf(body) };
}

const totalsOf = (nodes: OutlineNode[]): OutlineTotals => ({
  words: nodes.reduce((sum, n) => sum + n.words, 0),
  chapters: nodes.reduce((sum, n) => sum + n.chapters, 0),
  chaptersDone: nodes.reduce((sum, n) => sum + n.chaptersDone, 0),
});

/** The name of a plot point, which has no number. */
export const plotLabel = (plot: Pick<TreeNode, "title">) => plot.title.trim() || FALLBACK.plot;

export const placeOf = (row: OutlineRow): Place => ({
  parentId: realParent(row.parentId), section: row.section, index: row.index,
});

export const samePlace = (a: Place | null, b: Place | null) =>
  a === b || (!!a && !!b && a.parentId === b.parentId && a.section === b.section && a.index === b.index);

/**
 * Whether a drag has gone anywhere yet, so that nothing is said over "Picked up Chapter 3" until it has.
 * `landing` is undefined before the row is over anything, and null where it cannot land.
 */
export const hasLeft = (left: boolean, start: Place, landing: Place | null | undefined) =>
  left || (landing !== undefined && !samePlace(start, landing));

const realParent = (id: string | null) => (id?.startsWith("section:") ? null : id);
const rowParent = (place: Place) => (place.section === "body" ? place.parentId : sectionId(place.section));
const siblingsIn = (rows: OutlineRow[], parentId: string | null) =>
  rows.filter((r) => r.parentId === parentId && r.kind !== "section");

/** The row and everything inside it, which sit together in reading order. */
export function blockOf(rows: OutlineRow[], id: string): OutlineRow[] {
  const start = rows.findIndex((r) => r.id === id);
  if (start < 0) return [];
  const end = rows.findIndex((r, i) => i > start && r.depth <= rows[start].depth);
  return rows.slice(start, end < 0 ? undefined : end);
}

/**
 * Where the dragged row would land. Dragging down lands below the row it is over, dragging up lands above it,
 * and `offsetX` picks the level when a gap allows more than one. Between the scenes of another chapter, a chapter
 * goes to whichever end of that chapter is nearer. Null when there is no legal place.
 */
export function project(rows: OutlineRow[], activeId: string, overId: string, offsetX: number): Landing | null {
  const block = blockOf(rows, activeId);
  const active = block[0];
  const over = rows.find((r) => r.id === overId);
  if (!active || !over || active.kind === "section") return null;
  const { kind } = active;
  if ((kind === "page") === (over.section === "body")) return null;

  const start = rows.indexOf(active);
  const rest = rows.filter((r) => !block.includes(r));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const wanted = active.depth + Math.round(offsetX / INDENT);

  const landingAt = (gap: number): Landing | null => {
    const before = rest[gap - 1];
    const after = rest[gap];
    let best: Landing | null = null;
    // Each level open at this gap: inside the row above, beside it, beside its parent, and so on up.
    let sibling: OutlineRow | undefined;
    for (let parent: OutlineRow | undefined = before; ; parent = parent.parentId ? byId.get(parent.parentId) : undefined) {
      const depth = parent ? parent.depth + 1 : 0;
      const section = parent ? parent.section : "body";
      const parentKind = !parent || parent.kind === "section" ? null : parent.kind;
      const splits = after && after.depth > depth;
      const pastTheBook = !parent && before?.section === "back";
      if (!splits && !pastTheBook && canPlace(kind, parentKind, section)
        && (!best || Math.abs(depth - wanted) < Math.abs(best.depth - wanted))) {
        const parentId = parent?.id ?? null;
        best = {
          parentId: realParent(parentId), section, depth,
          index: parent?.expanded === false && !sibling
            ? parent.childCount
            : siblingsIn(rest.slice(0, gap), parentId).length,
          line: before && (before.section === section || !after)
            ? { id: before.id, edge: "bottom" }
            : { id: after.id, edge: "top" },
        };
      }
      if (!parent) return best;
      sibling = parent;
    }
  };

  if (block.includes(over)) return landingAt(start);
  const down = rows.indexOf(over) > start;
  // Coming from the other section, always land below, so its heading means first and its last page means last.
  const below = down || (kind === "page" && over.section !== active.section);
  const gap = rest.indexOf(over) + (below ? 1 : 0);
  const nearest = (by: 1 | -1) => {
    for (let at = gap; at > 0 && at <= rest.length; at += by) {
      const landing = landingAt(at);
      if (landing) return { landing, away: Math.abs(at - gap) };
    }
    return null;
  };
  const onward = nearest(down ? 1 : -1);
  // A scene turns back only into the chapter it is over, such as the first one of the book.
  const back = kind === "scene" && (onward || over.kind !== "chapter") ? null : nearest(down ? -1 : 1);
  return (back && (!onward || back.away < onward.away) ? back : onward)?.landing ?? null;
}

/** Said when a dragged row is somewhere it cannot land. */
export const REFUSAL: Record<NodeKind, string> = {
  act: "Acts go between the front and back matter.",
  part: "Parts go between the front and back matter.",
  chapter: "Chapters go between the front and back matter.",
  scene: "Scenes go inside a chapter.",
  page: "Pages go in the front or back matter.",
  plot: "Plot points go in the book, an act, a part or a chapter.",
};

/** One place up or down for the menu, crossing into the neighbouring chapter, act or part at the ends. Takes uncollapsed rows. */
export function step(rows: OutlineRow[], id: string, by: -1 | 1): Place | null {
  const row = rows.find((r) => r.id === id);
  if (!row || row.kind === "section") return null;
  const here = placeOf(row);
  if (siblingsIn(rows, row.parentId)[row.index + by]) return { ...here, index: row.index + by };

  const parent = rows.find((r) => r.id === here.parentId);
  if (!parent) return null;
  const level = parent.kind === "chapter" ? rows.filter((r) => r.kind === "chapter") : siblingsIn(rows, null);
  const next = level[level.indexOf(parent) + by];
  if (next && (parent.kind === "chapter" || holdsChapters(next.kind))) return { ...here, parentId: next.id, index: by < 0 ? next.childCount : 0 };
  return holdsChapters(parent.kind) ? { ...here, parentId: null, index: parent.index + (by > 0 ? 1 : 0) } : null;
}

/** "Chapter 4, The Lighthouse" */
export function spokenName(row: OutlineRow): string {
  if (row.number === null) return row.label;
  const kind = `${FALLBACK[row.kind as NodeKind]} ${row.number}`;
  return row.label === kind ? kind : `${kind}, ${row.label}`;
}

/** "before The Storm", with the new act, part or chapter when it changes. Takes uncollapsed rows. */
export function spokenPlace(rows: OutlineRow[], id: string, place: Place): string {
  const parentId = rowParent(place);
  const siblings = siblingsIn(rows, parentId).filter((r) => r.id !== id);
  const next = siblings[place.index];
  const previous = siblings[place.index - 1];
  const beside = next ? `before ${next.label}` : previous ? `after ${previous.label}` : "";
  const parent = rows.find((r) => r.id === parentId);
  const moved = rows.find((r) => r.id === id)?.parentId !== parentId;
  if (!moved && beside) return beside;
  const outside = rows.some((r) => r.kind === "act") ? "outside any act or part" : "outside any part";
  const inside = parent ? `in ${parent.kind === "section" ? `the ${parent.label.toLowerCase()}` : parent.label}` : outside;
  return beside ? `${beside}, ${inside}` : inside;
}
