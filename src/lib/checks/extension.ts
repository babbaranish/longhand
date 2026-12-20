"use client";

import "./checks.css";
import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { changes } from "@/lib/editor/changes";
import { replaceCommented } from "@/lib/editor/comment";
import { findingsFor, isHarperLoaded, loadHarper, type CheckOptions } from "./check";
import { readability, type Readability } from "./readability";
import type { Finding } from "./types";

const PAUSE = 700;

export interface ChecksOptions extends CheckOptions {
  enabled: boolean;
}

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
  activeId: string | null;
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

/** Underlines findings. Only ever adds decorations, never edits. Off until switched on here or by the checks panel. */
export function checksExtension(options: Partial<ChecksOptions> = {}): Extension {
  return Extension.create({
    name: "checks",
    addProseMirrorPlugins: () => [checksPlugin({ enabled: false, dictionary: [], ignoredRules: [], ...options })],
  });
}

export const checksState = (editor: Editor): ChecksState | undefined => key.getState(editor.state);

/** Changes preferences, switches the checks on or off, or tries again after a failure with { status: "checking" }. */
export function updateChecks(editor: Editor, patch: Partial<ChecksOptions> & { status?: "checking" }): void {
  const state = checksState(editor);
  if (!state) return;
  const switched = patch.enabled !== undefined && patch.enabled !== state.enabled;
  set(editor.view, {
    ...patch,
    ...(switched && { status: patch.enabled ? "checking" : "off", marks: DecorationSet.empty, ignored: DecorationSet.empty, found: null, activeId: null }),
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
        status: options.enabled ? "checking" : "off",
        marks: DecorationSet.empty,
        ignored: DecorationSet.empty,
        readability: null,
        found: null,
        activeId: null,
        typing: false,
      }),
      apply(tr, value) {
        const patch = tr.getMeta(key) as Partial<ChecksState> | undefined;
        if (!patch && !tr.docChanged && !tr.selectionSet) return value;
        const next = { ...value, ...patch };
        if (tr.docChanged) {
          return { ...next, marks: keepUnedited(next.marks, tr), ignored: keepUnedited(next.ignored, tr), typing: true };
        }
        if (!tr.selectionSet) return next;
        const { selection } = tr;
        const activeId = patch || !selection.empty ? next.activeId : idAt(value, selection.from);
        return value.typing || patch || activeId !== value.activeId ? { ...next, activeId, typing: false } : value;
      },
    },
    props: {
      decorations(state) {
        const value = key.getState(state)!;
        const shown = value.marks.remove(beingTyped(state, value));
        const active = value.activeId === null ? [] : marksFor(value, value.activeId);
        return shown.add(
          state.doc,
          active.map(({ from, to }) => Decoration.inline(from, to, { class: "check-active" })),
        );
      },
      handleClick(view, position) {
        const value = key.getState(view.state)!;
        const activeId = idAt(value, position);
        if (activeId !== value.activeId) set(view, { activeId });
        return false;
      },
    },
    view: (view) => new Checker(view),
  });
}

/** Runs the checks after a pause and puts the answers into the plugin's state. */
class Checker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private run = 0;

  constructor(private view: EditorView) {
    if (key.getState(view.state)!.enabled) this.schedule(0);
  }

  update(view: EditorView, before: EditorState) {
    const value = key.getState(view.state)!;
    const old = key.getState(before);
    if (!value.enabled) {
      if (old?.enabled) this.stop();
      return;
    }
    const asked =
      !old?.enabled ||
      value.dictionary !== old.dictionary ||
      value.ignoredRules !== old.ignoredRules ||
      (old.status === "failed" && value.status === "checking");
    if (asked) this.schedule(0);
    else if (view.state.doc !== before.doc) this.schedule(PAUSE);
  }

  destroy() {
    this.stop();
  }

  private stop() {
    clearTimeout(this.timer);
    this.run++;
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
    let { status } = key.getState(this.view.state)!;
    if (status !== "failed") {
      if (status !== "ready") this.show(blocks, isHarperLoaded() ? "checking" : "loading");
      status = await loadHarper(texts).then(() => "ready" as const, () => "failed" as const);
      // The text or the preferences moved on while we waited. A later run is on its way.
      if (run !== this.run) return;
    }
    this.show(blocks, status);
  }

  private show(blocks: Block[], status: ChecksStatus) {
    const { state } = this.view;
    const value = key.getState(state)!;
    const texts = blocks.map((block) => block.text);
    const marks = findingsFor(texts, value).flatMap((findings, index) =>
      findings.map((finding) => {
        const from = blocks[index].start + finding.start;
        const to = blocks[index].start + finding.end;
        const spec = { finding, edges: edgesOf(state.doc, from, to) };
        return Decoration.inline(from, to, { class: `check check-${finding.kind}` }, spec);
      }),
    );
    // Identical places are told apart by counting, so when one goes the others change id. Until the next visit, the
    // chosen and the ignored places are known by where they are.
    const { activeId } = value;
    const [active] = activeId === null ? [] : marksFor(value, activeId);
    const same = active && marks.find((mark) => samePlace(mark, active));
    const before = value.ignored.find();
    const firstCheck = value.status === "loading" || value.status === "checking";
    const ignored = marks.filter(
      (mark) => before.some((old) => samePlace(mark, old)) || (firstCheck && ignoredIds.has(mark.spec.finding.id)),
    );
    for (const old of before) ignoredIds.delete(old.spec.finding.id);
    for (const mark of ignored) ignoredIds.add(mark.spec.finding.id);
    const shown = marks.filter((mark) => !ignored.includes(mark));
    const finished = status === "ready" || status === "failed";
    set(this.view, {
      status,
      activeId: same ? (same.spec.finding as Finding).id : null,
      found: finished && (value.found === null || !this.view.hasFocus()) ? shown.length : value.found,
      marks: DecorationSet.create(state.doc, shown),
      ignored: DecorationSet.create(state.doc, ignored),
      readability: readability(texts.join("\n\n")),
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

function keepUnedited(marks: DecorationSet, tr: Transaction): DecorationSet {
  const { doc } = tr;
  const moved = marks.map(changes(tr), doc);
  const edited = moved.find().filter(({ from, to, spec }) => {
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

/** The finding at a position, or the shortest where a word sits inside a long sentence. */
function idAt({ marks }: ChecksState, position: number): string | null {
  const [mark] = marks.find(position, position).sort((a, b) => a.to - a.from - (b.to - b.from));
  return mark ? (mark.spec.finding as Finding).id : null;
}

const samePlace = (a: Decoration, b: Decoration) =>
  a.from === b.from && a.to === b.to && a.spec.finding.rule === b.spec.finding.rule;

const marksFor = ({ marks }: ChecksState, id: string) =>
  marks.find(undefined, undefined, (spec) => (spec.finding as Finding).id === id);

const set = (view: EditorView, patch: Partial<ChecksState>) => view.dispatch(view.state.tr.setMeta(key, patch));
