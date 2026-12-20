"use client";

import "./checks.css";
import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Selection } from "@tiptap/pm/state";
import { StepMap, type Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { changes } from "@/lib/editor/changes";
import { replaceCommented } from "@/lib/editor/comment";
import { findingsFor, isHarperLoaded, loadHarper, type CheckOptions } from "./check";
import { readability, type Readability } from "./readability";
import type { Finding } from "./types";

const PAUSE = 700;
/** A writer who stops this long in or right after a word is done with it for now. */
const REST = 1500;
/** Where the browser cannot say when it is idle. */
const SETTLE = 1000;
/** An engine that did not start, offline for example, is tried again with the next typing after this long. */
const RETRY = 60_000;

export interface ChecksOptions extends CheckOptions {
  /** The checks panel is open. It lists everything, and what it lists is underlined. */
  panel: boolean;
  /** Underline slips while writing, also without the panel. */
  writing: boolean;
  /** A click on an underlined word opens its card. */
  cards: boolean;
}

const isOn = ({ panel, writing }: ChecksOptions) => panel || writing;

/** Style is the writer's business, so it waits in the panel until asked for. */
const isStyle = ({ kind, rule }: Finding) => kind === "long_sentence" || rule === "NearbyRepeat";

/** loading: the first time in this visit, which takes a moment. checking: the checker is here, the chapter is new. */
export type ChecksStatus = "off" | "loading" | "checking" | "ready" | "failed";

interface ChecksState extends ChecksOptions {
  status: ChecksStatus;
  marks: DecorationSet;
  /** Places the writer chose to ignore. Not drawn, but moved with the text like the rest. */
  ignored: DecorationSet;
  readability: Readability | null;
  /** How many the last finished check found, for announcing. Left alone while the writer is in the text. */
  found: number | null;
  /** The finding the panel points at. */
  activeId: string | null;
  /** The finding shown beside its word. With focus, the keyboard asked for it. */
  card: { id: string; focus: boolean } | null;
  typing: boolean;
}

export interface PlacedFinding {
  finding: Finding;
  from: number;
  to: number;
}

const key = new PluginKey<ChecksState>("checks");

// Kept for as long as the page is open, so "Ignore once" outlasts a visit to another chapter.
const ignoredIds = new Set<string>();

/** Underlines findings. Only ever adds decorations, never edits. Off until switched on with updateChecks. */
export function checksExtension(options: Partial<ChecksOptions> = {}): Extension {
  return Extension.create({
    name: "checks",
    addProseMirrorPlugins: () => [checksPlugin({ panel: false, writing: false, cards: false, dictionary: [], ignoredRules: [], ...options })],
  });
}

export const checksState = (editor: Editor): ChecksState | undefined => key.getState(editor.state);

/** Changes preferences, says where the checks are wanted, or tries again after a failure with { status: "checking" }. */
export function updateChecks(editor: Editor, patch: Partial<ChecksOptions> & { status?: "checking" }): void {
  const state = checksState(editor);
  if (!state) return;
  if (Object.entries(patch).every(([name, value]) => state[name as keyof typeof patch] === value)) return;
  const on = isOn({ ...state, ...patch });
  const none = DecorationSet.empty;
  set(editor.view, {
    ...patch,
    ...(patch.panel === true && !state.panel && { found: null, card: null }),
    ...(patch.panel === false && state.panel && {
      found: null,
      activeId: null,
      marks: state.marks.remove(state.marks.find(undefined, undefined, (spec) => isStyle(spec.finding))),
    }),
    ...(patch.cards === false && { card: null }),
    ...(on !== isOn(state) && { status: on ? "checking" : "off", marks: none, ignored: none, activeId: null, card: null }),
  });
}

/** Findings in reading order, without one the writer is still typing. */
export function visibleFindings(state: EditorState): PlacedFinding[] {
  const value = key.getState(state);
  if (!value) return [];
  return value.marks
    .remove(beingTyped(state, value))
    .find()
    .map(({ from, to, spec }) => ({ finding: spec.finding as Finding, from, to }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
}

export function ignoreOnce(editor: Editor, { id }: Finding): void {
  ignoredIds.add(id);
  const state = checksState(editor);
  if (!state) return;
  const { doc } = editor.state;
  const marks = state.marks.remove(marksFor(state, id));
  set(editor.view, {
    marks,
    found: marks.find().length,
    ignored: state.ignored.add(doc, marksFor(state, id)),
  });
}

/** Opens the card for the finding at the caret and gives it the keyboard. False when there is none. */
export function openCard(editor: Editor): boolean {
  const state = checksState(editor);
  const id = state && idAt(underlined(editor.state, state), editor.state.selection.from);
  if (!id) return false;
  set(editor.view, { card: { id, focus: true } });
  editor.view.dom.querySelector(".check-active")?.scrollIntoView({ block: "nearest" });
  return true;
}

/** False when no card was open. */
export function closeCard(editor: Editor): boolean {
  if (!checksState(editor)?.card) return false;
  set(editor.view, { card: null });
  return true;
}

/** Hands the finding on the card to the panel, which is about to open. */
export const chooseFinding = (editor: Editor, { id }: Finding): void => set(editor.view, { activeId: id, card: null });

export function cardFinding(editor: Editor): Finding | null {
  const state = checksState(editor);
  const [mark] = state?.card ? marksFor(state, state.card.id) : [];
  return mark ? (mark.spec.finding as Finding) : null;
}

/** Selects a finding in the text and scrolls to it. Without focus, the keyboard stays in the panel. */
export function showFinding(editor: Editor, { id }: Finding, { focus = true } = {}): void {
  const state = checksState(editor);
  const [mark] = state ? marksFor(state, id) : [];
  if (!mark) return;
  const { view } = editor;
  const { tr } = view.state;
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, mark.from, mark.to)).setMeta(key, { activeId: id }));
  if (focus) view.focus();
  // ProseMirror only scrolls to a selection that has focus. checks.css keeps the place clear of the toolbar.
  view.dom.querySelector(".check-active")?.scrollIntoView({ block: "nearest" });
}

/** Makes one replacement as its own undo step. Returns false when the text is no longer what was checked. */
export function acceptSuggestion(editor: Editor, finding: Finding, suggestion: string): boolean {
  const state = checksState(editor);
  const [mark] = state ? marksFor(state, finding.id) : [];
  const { doc, tr, schema } = editor.state;
  if (!mark || !editor.isEditable || textOf(doc, mark.from, mark.to) !== finding.excerpt) return false;

  // Only the letters that differ are replaced, so bold or italic on the rest of the word is untouched.
  const { excerpt } = finding;
  const shortest = Math.min(excerpt.length, suggestion.length);
  let same = 0;
  while (same < shortest && excerpt[same] === suggestion[same]) same++;
  let sameAtEnd = 0;
  while (sameAtEnd < shortest - same && excerpt.at(-1 - sameAtEnd) === suggestion.at(-1 - sameAtEnd)) sameAtEnd++;
  const from = mark.from + same;
  const to = mark.to - sameAtEnd;
  const insert = suggestion.slice(same, suggestion.length - sameAtEnd);
  const place = doc.resolve(from);
  const marks = (same > 0 ? place.nodeBefore : place.nodeAfter)?.marks;

  // Yjs joins edits made within half a second into one undo step. This one stands alone.
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  replaceCommented(tr, from, to, () => (insert ? tr.replaceWith(from, to, schema.text(insert, marks)) : tr.delete(from, to)));
  editor.view.dispatch(tr);
  undo?.stopCapturing();
  return true;
}

export function checksPlugin(options: ChecksOptions): Plugin<ChecksState> {
  return new Plugin<ChecksState>({
    key,
    state: {
      init: () => ({
        ...options,
        status: isOn(options) ? "checking" : "off",
        marks: DecorationSet.empty,
        ignored: DecorationSet.empty,
        readability: null,
        found: null,
        activeId: null,
        card: null,
        typing: false,
      }),
      apply(tr, value) {
        const patch = tr.getMeta(key) as Partial<ChecksState> | undefined;
        if (!patch && !tr.docChanged && !tr.selectionSet) return value;
        const next = { ...value, ...patch };
        if (tr.docChanged) {
          const mapping = changes(tr);
          const marks = keepUnedited(next.marks, mapping, tr.doc);
          return {
            ...next,
            marks,
            ignored: keepUnedited(next.ignored, mapping, tr.doc),
            // A change elsewhere, from another device for example, leaves the card open.
            card: cardAt({ ...next, marks }, tr.selection),
            // A comment or bold on the word is not typing.
            typing: next.typing || mapping.maps.some((map) => map !== StepMap.empty),
          };
        }
        if (!tr.selectionSet) return next;
        if (patch) return { ...next, typing: false };
        const { selection } = tr;
        // Without the panel nothing lights up as the caret passes.
        const activeId = value.panel && selection.empty ? idAt(value.marks, selection.from) : value.activeId;
        const card = cardAt(value, selection);
        const same = !value.typing && activeId === value.activeId && card === value.card;
        return same ? value : { ...next, activeId, card, typing: false };
      },
    },
    props: {
      decorations(state) {
        const value = key.getState(state)!;
        const chosen = value.card?.id ?? (value.panel ? value.activeId : null);
        const active = chosen === null ? [] : marksFor(value, chosen);
        return underlined(state, value).add(
          state.doc,
          active.map(({ from, to }) => Decoration.inline(from, to, { class: "check-active" })),
        );
      },
      handleClick(view, position, event) {
        const value = key.getState(view.state)!;
        const id = idAt(value.marks, position);
        if (value.panel) {
          if (id !== value.activeId) set(view, { activeId: id });
          return false;
        }
        const card = cardFor(view, position, event);
        if (card || value.card) set(view, { card });
        return false;
      },
    },
    view: (view) => new Checker(view),
  });
}

/** The card that a click in the text opens. Null also where this editor has no checks. */
export function cardFor(view: EditorView, position: number, event: MouseEvent): ChecksState["card"] {
  const value = key.getState(view.state);
  if (!value?.cards || value.panel || !view.editable) return null;
  // The space after a word at the end of a line has the word's position too.
  const id = (event.target as Element).closest(".check") && idAt(value.marks, position);
  return id ? { id, focus: false } : null;
}

/** Runs the checks after a pause and puts the answers into the plugin's state. */
class Checker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rest: ReturnType<typeof setTimeout> | undefined;
  private run = 0;
  private failedAt = -Infinity;

  constructor(private view: EditorView) {
    const value = key.getState(view.state)!;
    if (isOn(value)) this.start(value);
  }

  update(view: EditorView, before: EditorState) {
    const value = key.getState(view.state)!;
    const old = key.getState(before);
    if (!isOn(value)) {
      if (old && isOn(old)) this.stop();
      return;
    }
    if (!old || !isOn(old)) return this.start(value);
    const asked = (value.panel && !old.panel) || (old.status === "failed" && value.status === "checking");
    if (asked) this.failedAt = -Infinity;
    if (asked || value.dictionary !== old.dictionary || value.ignoredRules !== old.ignoredRules) this.schedule(0);
    else if (view.state.doc !== before.doc) {
      this.schedule(PAUSE);
      this.waitForRest();
    }
  }

  destroy() {
    clearTimeout(this.rest);
    this.stop();
  }

  private stop() {
    clearTimeout(this.timer);
    this.run++;
  }

  /** The panel was asked for. Underlining was not, so it waits until opening the chapter is done. */
  private start({ panel }: ChecksState) {
    if (panel) return this.schedule(0);
    if (typeof requestIdleCallback !== "function") return this.schedule(SETTLE);
    this.stop();
    const { run } = this;
    requestIdleCallback(() => void (run === this.run && this.check(run)));
  }

  private waitForRest() {
    clearTimeout(this.rest);
    this.rest = setTimeout(() => {
      if (this.view.composing) this.waitForRest();
      else if (key.getState(this.view.state)!.typing) set(this.view, { typing: false });
    }, REST);
  }

  private schedule(wait: number) {
    this.stop();
    const { run } = this;
    this.timer = setTimeout(() => void this.check(run), wait);
  }

  private async check(run: number) {
    // Redrawing would break up a character that is still being composed.
    if (this.view.composing) return this.schedule(PAUSE);
    const blocks = readBlocks(this.view.state.doc);
    const texts = blocks.map((block) => block.text);
    const { status: before, panel } = key.getState(this.view.state)!;
    const failedLately = Date.now() - this.failedAt < RETRY;
    if (panel && before !== "ready" && before !== "failed") this.show(blocks, isHarperLoaded() ? "checking" : "loading");
    const loaded = !failedLately && (await loadHarper(texts).then(() => true, () => false));
    if (!loaded && !failedLately) this.failedAt = Date.now();
    // The text or the preferences moved on while we waited. A later run is on its way.
    if (run !== this.run) return;
    // Only the panel talks about an engine that stopped. A writer keeps the underlines there are.
    if (!loaded && before === "ready" && !panel) return;
    this.show(blocks, loaded ? "ready" : "failed");
  }

  private show(blocks: Block[], status: ChecksStatus) {
    const { state } = this.view;
    const value = key.getState(state)!;
    const texts = blocks.map((block) => block.text);
    // The same finding stays the same object, so the editor and the panel see that there is nothing to draw again.
    const known = new Map(value.marks.find().map(({ spec }) => [(spec.finding as Finding).id, spec.finding as Finding]));
    const marks = findingsFor(texts, value).flatMap((findings, index) =>
      findings.map((fresh) => {
        const old = known.get(fresh.id);
        const finding = old && old.start === fresh.start && old.message === fresh.message ? old : fresh;
        const from = blocks[index].start + finding.start;
        const to = blocks[index].start + finding.end;
        const spec = { finding, edges: edgesOf(state.doc, from, to) };
        const { kind } = finding;
        const wrong = kind === "spelling" || kind === "grammar";
        return Decoration.inline(from, to, { class: `check check-${kind}`, ...(wrong && { "aria-invalid": kind }) }, spec);
      }),
    );
    // Identical places are told apart by counting, so when one goes the others change id. Until the next visit, the
    // chosen and the ignored places are known by where they are.
    const idNow = (id: string | undefined | null) => {
      const [was] = id ? marksFor(value, id) : [];
      const now = was && marks.find((mark) => samePlace(mark, was));
      return now ? (now.spec.finding as Finding).id : null;
    };
    const { card } = value;
    const cardId = idNow(card?.id);
    const before = value.ignored.find();
    const firstCheck = value.status === "loading" || value.status === "checking";
    const ignored = marks.filter(
      (mark) => before.some((old) => samePlace(mark, old)) || (firstCheck && ignoredIds.has(mark.spec.finding.id)),
    );
    for (const old of before) ignoredIds.delete(old.spec.finding.id);
    for (const mark of ignored) ignoredIds.add(mark.spec.finding.id);
    const shown = marks.filter((mark) => !ignored.includes(mark) && (value.panel || !isStyle(mark.spec.finding)));
    const finished = status === "ready" || status === "failed";
    set(this.view, {
      status,
      activeId: idNow(value.activeId),
      card: card && cardId ? { ...card, id: cardId } : null,
      found: finished && (value.found === null || !this.view.hasFocus()) ? shown.length : value.found,
      marks: DecorationSet.create(state.doc, shown),
      ignored: DecorationSet.create(state.doc, ignored),
      readability: value.panel ? readability(texts.join("\n\n")) : value.readability,
    });
  }
}

interface Block {
  text: string;
  start: number;
}

function readBlocks(doc: Node): Block[] {
  const blocks: Block[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    blocks.push({ text: textOf(node, 0, node.content.size), start: position + 1 });
    return false;
  });
  return blocks;
}

/** Text with one character for everything that takes up one position, so the two can be added together. */
const textOf = (node: Node, from: number, to: number) =>
  node.textBetween(from, to, "\n", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "\ufffc"));

/** Whether a letter touches either end. It changes when someone types on at the edge of a word. */
const edgesOf = (doc: Node, from: number, to: number) =>
  [textOf(doc, from - 1, from), textOf(doc, to, Math.min(to + 1, doc.content.size))]
    .map((neighbour) => /[\p{L}\p{M}\p{N}]/u.test(neighbour))
    .join();

function keepUnedited(marks: DecorationSet, mapping: Mapping, doc: Node): DecorationSet {
  const moved = marks.map(mapping, doc);
  // Only words that touch a change can be different. Reading them all would slow down every key in a long chapter.
  const touched = mapping.maps.flatMap((map, index) => {
    const later = mapping.slice(index + 1);
    const near: Decoration[] = [];
    map.forEach((_from, _to, from, to) => void near.push(...moved.find(later.map(from, -1), later.map(to, 1))));
    return near;
  });
  const edited = touched.filter(({ from, to, spec }) => {
    const { excerpt } = spec.finding as Finding;
    return textOf(doc, from, to) !== excerpt || edgesOf(doc, from, to) !== spec.edges;
  });
  return edited.length ? moved.remove(edited) : moved;
}

function beingTyped({ selection }: EditorState, { typing, marks }: ChecksState): Decoration[] {
  if (!typing || !selection.empty) return [];
  const caret = selection.from;
  return marks
    .find(caret, caret)
    .filter(({ from, to, spec }) => from < caret && caret <= to && (spec.finding as Finding).kind !== "long_sentence");
}

/** What the text shows as underlined. While writing, underlines appear when they are all there, or not at all. */
const underlined = (state: EditorState, value: ChecksState): DecorationSet =>
  value.panel || value.status === "ready" ? value.marks.remove(beingTyped(state, value)) : DecorationSet.empty;

/** The card closes when its word is edited or the caret leaves it. */
function cardAt(value: ChecksState, { from, to }: Selection): ChecksState["card"] {
  const [word] = value.card ? marksFor(value, value.card.id) : [];
  return word && word.from <= from && to <= word.to ? value.card : null;
}

/** The finding at a position, or the shortest where a word sits inside a long sentence. */
function idAt(marks: DecorationSet, position: number): string | null {
  const [mark] = marks.find(position, position).sort((a, b) => a.to - a.from - (b.to - b.from));
  return mark ? (mark.spec.finding as Finding).id : null;
}

const samePlace = (a: Decoration, b: Decoration) =>
  a.from === b.from && a.to === b.to && a.spec.finding.rule === b.spec.finding.rule;

const marksFor = ({ marks }: ChecksState, id: string) =>
  marks.find(undefined, undefined, (spec) => (spec.finding as Finding).id === id);

const set = (view: EditorView, patch: Partial<ChecksState>) => view.dispatch(view.state.tr.setMeta(key, patch));
