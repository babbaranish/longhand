"use client";

import { Selection } from "@tiptap/pm/state";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { ArrowDown, ArrowLeftRight, ArrowUp, Ellipsis, FileText, SlidersHorizontal, Star, X } from "lucide-react";
import { memo, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { Editor } from "@/components/editor/Editor";
import { Toolbar } from "@/components/editor/Toolbar";
import { CommentsPanel } from "@/components/panels/CommentsPanel";
import { Button, IconButton, Menu, SaveStatus, Select, Sheet, Switch, useToast } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { selectCommentAtCaret, startComment } from "@/lib/comments/extension";
import type { Change, Comparison } from "@/lib/compare/diff";
import { CompareMarks, hideMarks, showComparison, type SideName, startOf } from "@/lib/compare/extension";
import { type Box, matchingPlace, ScrollLink } from "@/lib/compare/scroll";
import { matches } from "@/lib/editor/shortcuts";
import { useDocument } from "@/lib/manuscript/use-document";
import type { Draft, Preferences, TreeNode } from "@/lib/types";
import { DeletedDraft } from "./DeletedDraft";
import { type DraftResult, isComing } from "./draft-list";
import { DraftWords, icon, messageOf, PrimaryDialog, PrimaryMark } from "./parts";
import { useComparison } from "./use-comparison";
import { useDrafts } from "./use-drafts";

/** One list for every draft: a new one would make the editor start again. */
const MARKS = [CompareMarks];
/** Comparing, counting and saving redraw what is around the text, never the text. */
const QuietEditor = memo(Editor);

/** Narrower than this, two columns of prose leave too few words on a line, so one side shows at a time. */
const TWO_SIDES = 900;
const SIDES = ["left", "right"] as const;
const NAMES: Record<SideName, string> = { left: "Left", right: "Right" };

const SPOKEN: Record<Change["kind"], string> = {
  changed: "a changed paragraph",
  removed: "only in the left draft",
  added: "only in the right draft",
  replaced: "different text on each side",
};

/** Two drafts of a chapter beside each other, both open for writing. It fills its parent, which needs a height. */
export function CompareView({ node, left, right, preferences, onSwap, onOpen, onClose, onChange }: {
  node: TreeNode;
  left: string;
  right: string;
  preferences: Preferences;
  /** The writer chose other drafts, or the same two the other way round. */
  onSwap(left: string, right: string): void;
  onOpen(documentId: string): void;
  onClose(): void;
  onChange(change: DraftResult): void;
}) {
  const toast = useToast();
  const { drafts, deleted, list } = useDrafts(node.id);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const leftPane = useRef<HTMLDivElement>(null);
  const rightPane = useRef<HTMLDivElement>(null);
  const [leftEditor, setLeftEditor] = useState<TiptapEditor | null>(null);
  const [rightEditor, setRightEditor] = useState<TiptapEditor | null>(null);
  /** The side the writer is in. The toolbar works on it, and on a narrow screen it is the one that shows. */
  const [side, setSide] = useState<SideName>("left");
  const [show, setShow] = useState(true);
  const [together, setTogether] = useState(true);
  const [comments, setComments] = useState<{ side: SideName; focus: boolean } | null>(null);
  const [promoting, setPromoting] = useState<Draft | null>(null);
  const narrow = useNarrow(root);

  const comparison = useComparison(leftEditor, rightEditor);
  const [step, setStep] = useState<{ comparison: Comparison; index: number } | null>(null);
  const found = comparison?.changes ?? [];
  // After an edit the changes are new ones, and the one that was shown may be gone.
  const current = step && step.comparison === comparison ? step.index : null;

  const editors = { left: leftEditor, right: rightEditor };
  const ids = { left, right };
  const active = editors[side];
  const readable = drafts?.filter((draft) => !isComing(draft)) ?? null;
  const loadDeleted = useEffectEvent(() => void list.refreshDeleted().catch(() => {}));
  useEffect(() => loadDeleted(), []);

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  // ---- Marks and scrolling ----
  const pairs = useRef<[number, number][]>([]);
  const link = useRef<ScrollLink | null>(null);
  const change = comparison && current !== null ? comparison.changes[current] : null;
  useEffect(() => {
    if (!leftEditor || !rightEditor || !comparison) return;
    const shown = [leftEditor, rightEditor].map((editor, i) => showComparison(editor, SIDES[i], comparison, { draw: show, current: change }));
    if (shown.every(Boolean)) {
      pairs.current = comparison.rows.flatMap((row) => (row.left !== null && row.right !== null ? [[row.left, row.right] as [number, number]] : []));
    }
    if (!show) [leftEditor, rightEditor].forEach(hideMarks);
  }, [leftEditor, rightEditor, comparison, show, change]);

  useEffect(() => {
    const panes = [leftPane.current, rightPane.current] as const;
    if (!leftEditor || !rightEditor || !panes[0] || !panes[1]) return;
    const measure = (to: 0 | 1) => (pair: number) =>
      boxOf(to ? rightEditor : leftEditor, panes[to]!, pairs.current[pair]?.[to]);
    const made = new ScrollLink([panes[0], panes[1]], (from, y) =>
      matchingPlace(y, pairs.current.length, measure(from), measure(from ? 0 : 1)),
    );
    link.current = made;
    return () => {
      made.stop();
      link.current = null;
      pairs.current = [];
    };
  }, [leftEditor, rightEditor]);

  // With one side showing, the other always comes along, so that it is at the same place when it is looked at.
  useEffect(() => {
    if (link.current) link.current.on = together || narrow;
  }, [leftEditor, rightEditor, together, narrow]);

  function goTo(index: number) {
    if (!comparison || !found.length) return;
    const next = (index + found.length) % found.length;
    const { [side]: here } = found[next];
    const to: SideName = here !== null ? side : side === "left" ? "right" : "left";
    const editor = editors[to];
    const pane = (to === "left" ? leftPane : rightPane).current;
    const block = found[next][to];
    const box = editor && pane && boxOf(editor, pane, block);
    if (editor && box && block !== null) {
      link.current?.show(to === "left" ? 0 : 1, box.top);
      // The caret waits at the change, for whoever goes on with the keyboard.
      const { state, view } = editor;
      view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(startOf(editor, block)! + 1))));
    }
    setSide(to);
    setStep({ comparison, index: next });
  }
  // The change that was shown before an edit is often the one that was just settled, and the next has its number now.
  const ahead = () => goTo(current !== null ? current + 1 : step ? Math.min(step.index, found.length - 1) : 0);
  const back = () => goTo((current ?? step?.index ?? 0) - 1);

  // ---- Comments and keys ----
  const asked = useEffectEvent((from: SideName, id: string | null) => {
    setSide(from);
    setComments({ side: from, focus: id === null });
  });
  useEffect(() => {
    const stops = ([["left", leftEditor], ["right", rightEditor]] as const).map(([name, editor]) => {
      const listen = ({ id }: { id: string | null }) => asked(name, id);
      editor?.on("showComments", listen);
      return () => void editor?.off("showComments", listen);
    });
    return () => stops.forEach((stop) => stop());
  }, [leftEditor, rightEditor]);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.isComposing || event.repeat || !active || !target?.closest(".manuscript") || !root.current?.contains(target)) return;
    if (matches(event, preferences.shortcuts.sceneBreak)) {
      event.preventDefault();
      if (active.isEditable) active.chain().focus().insertSceneBreak().run();
    } else if (matches(event, preferences.shortcuts.comment)) {
      event.preventDefault();
      if (startComment(active)) return;
      selectCommentAtCaret(active);
      setComments({ side, focus: true });
    }
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, []);

  async function makePrimary(draft: Draft) {
    try {
      onChange(await list.makePrimary(draft.id));
    } catch (error) {
      toast(messageOf(error), { tone: "error" });
    }
  }

  const swap = () => {
    setSide(side === "left" ? "right" : "left");
    onSwap(right, left);
  };
  const same = left === right;
  const count = same ? "" : !comparison ? "Comparing"
    : !found.length ? "These drafts are the same"
    : `${current === null ? "" : `${current + 1} of `}${found.length.toLocaleString()} ${found.length === 1 ? "change" : "changes"}`;

  return (
    <div
      ref={root} role="group" aria-labelledby="compare-title"
      className={cx("flex h-full min-h-0 flex-col bg-page", comments && "pb-[45dvh]")}
    >
      <header className="flex shrink-0 flex-col gap-1.5 border-b border-line px-3 py-1.5 print:hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 ref={heading} id="compare-title" tabIndex={-1} className={cx("text-sm font-semibold outline-none", narrow && "sr-only")}>Compare drafts</h2>
          <div role="group" aria-label="Changes" className="flex min-w-0 items-center gap-0.5">
            <IconButton label="Previous change" disabled={!show || !found.length} onClick={back}><ArrowUp {...icon} /></IconButton>
            <IconButton label="Next change" disabled={!show || !found.length} onClick={ahead}><ArrowDown {...icon} /></IconButton>
            <p className="px-1.5 text-sm text-ink-soft tabular-nums">{count}</p>
          </div>
          <p role="status" className="sr-only">{change && `Change ${current! + 1} of ${found.length}, ${SPOKEN[change.kind]}`}</p>
          <div className="ml-auto flex items-center gap-x-4">
            {narrow ? (
              <Menu
                label="View"
                trigger={<span className="inline-flex size-9 items-center justify-center touch:size-11"><SlidersHorizontal {...icon} /></span>}
                items={[
                  { label: "Show changes", current: show, onSelect: () => setShow(!show) },
                  { label: "Swap sides", icon: ArrowLeftRight, onSelect: swap },
                ]}
              />
            ) : (
              <>
                <Switch label="Show changes" checked={show} onChange={setShow} className="w-auto gap-2 whitespace-nowrap" />
                <Switch label="Scroll together" checked={together} onChange={setTogether} className="w-auto gap-2 whitespace-nowrap" />
                <IconButton label="Swap sides" onClick={swap}><ArrowLeftRight {...icon} /></IconButton>
              </>
            )}
            <Button variant="quiet" onClick={onClose}><X {...icon} />Close</Button>
          </div>
        </div>
        {narrow && (
          <div role="group" aria-label="Side to show" className="flex gap-1">
            {SIDES.map((name) => (
              <button
                key={name} type="button" aria-pressed={side === name} onClick={() => setSide(name)}
                className={cx(
                  "h-9 min-w-0 flex-1 truncate rounded-sm border px-2 text-sm touch:h-11",
                  side === name ? "border-green bg-green-wash font-medium text-ink" : "border-line text-ink-soft hover:bg-ink/8",
                )}
              >
                {[NAMES[name], readable?.find(({ id }) => id === ids[name])?.name].filter(Boolean).join(": ")}
              </button>
            ))}
          </div>
        )}
        {show && found.length > 0 && <Legend />}
      </header>
      <div className={cx("z-10 shrink-0 border-line bg-page md:border-b md:py-1 print:hidden", comments && "max-md:hidden")}>
        <Toolbar key={side} editor={active} items={preferences.toolbar} projectId={node.projectId} />
      </div>

      <div className={cx("grid min-h-0 flex-1", narrow ? "grid-cols-1" : "grid-cols-2")}>
        {SIDES.map((name) => {
          const id = ids[name];
          const other = ids[name === "left" ? "right" : "left"];
          const draft = readable?.find((one) => one.id === id);
          // One that was deleted while it is open stays, with its text.
          const gone = draft ? undefined : deleted?.find((one) => one.id === id);
          const hidden = narrow && side !== name;
          const missing = (readable && deleted && !draft && !gone) || (same && name === "right");
          return (
            <section
              key={name} aria-label={`${NAMES[name]} draft`} inert={hidden} onFocusCapture={() => setSide(name)}
              className={cx(
                "compare-pane row-start-1 flex min-h-0 min-w-0 flex-col",
                narrow ? "col-start-1" : name === "right" && "border-l border-line",
                // Not taken away: it keeps its size and its place, so that it can be measured and follow along.
                hidden && "invisible",
              )}
            >
              <div className="shrink-0 border-b border-line bg-rail px-3 py-1.5 print:hidden">
                <div className="flex items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <Select
                      aria-label={`${NAMES[name]} draft`} value={missing ? "" : id}
                      onChange={({ target: { value } }) => (name === "left" ? onSwap(value, right) : onSwap(left, value))}
                    >
                      {missing && <option value="" disabled>Choose a draft</option>}
                      {!readable && <option value={id}>Loading drafts</option>}
                      {gone && <option value={id}>{`${gone.name} (deleted)`}</option>}
                      {readable?.map((one) => (
                        <option key={one.id} value={one.id} disabled={one.id === other}>
                          {one.name + (one.isPrimary ? " (primary)" : "")}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {draft && !missing && (
                    <Menu
                      label={`Actions for ${draft.name}`}
                      trigger={<span className="inline-flex size-9 items-center justify-center touch:size-11"><Ellipsis {...icon} /></span>}
                      items={[
                        { label: "Open on its own", icon: FileText, onSelect: () => onOpen(draft.id) },
                        ...(draft.isPrimary ? [] : [{ label: "Make primary", icon: Star, onSelect: () => setPromoting(draft) }]),
                      ]}
                    />
                  )}
                </div>
                {!missing && (
                  <div className="flex flex-wrap items-center gap-x-3 text-xs text-ink-soft">
                    {draft?.isPrimary && <PrimaryMark />}
                    {draft && <DraftWords draft={draft} />}
                    <DraftSave key={id} documentId={id} />
                  </div>
                )}
              </div>
              {!missing && <DeletedDraft key={id} node={node} documentId={id} onOpen={onOpen} />}
              <div
                ref={name === "left" ? leftPane : rightPane}
                className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
              >
                {missing ? (
                  <p className="px-5 py-12 text-center text-sm text-pretty text-ink-soft">
                    {same ? "Choose another draft to compare with." : "This draft is no longer here. Choose another one."}
                  </p>
                ) : (
                  <DraftText
                    key={id} documentId={id} projectId={node.projectId} preferences={preferences}
                    label={`${NAMES[name]} draft, ${(draft ?? gone)?.name ?? node.title}`}
                    onReady={name === "left" ? setLeftEditor : setRightEditor}
                  />
                )}
              </div>
            </section>
          );
        })}
      </div>

      <Sheet
        open={comments !== null} onClose={() => setComments(null)} side="bottom" focusOnOpen={comments?.focus ?? true}
        title={`Comments, ${comments?.side ?? side} draft`}
      >
        {comments && (
          <CommentsPanel editor={editors[comments.side]} documentId={ids[comments.side]} shortcut={preferences.shortcuts.comment} />
        )}
      </Sheet>
      <PrimaryDialog
        draft={promoting} primary={drafts?.find((draft) => draft.isPrimary)} onClose={() => setPromoting(null)}
        onConfirm={(draft) => void makePrimary(draft)}
      />
    </div>
  );
}

/** What the marks mean, drawn as they are in the text. */
const Legend = () => (
  <ul aria-label="What the marks mean" className="flex flex-wrap gap-x-5 gap-y-0.5 text-xs text-ink-soft short:hidden">
    <li><span className="compare-words compare-removed text-ink">Struck through</span> only in the left draft</li>
    <li><span className="compare-words compare-added text-ink">Underlined</span> only in the right draft</li>
    <li><span aria-hidden="true" className="mr-1.5 inline-block h-3 border-l-2 border-line-strong align-[-0.15em]" />Line in the margin: a changed paragraph</li>
  </ul>
);

/** Its own component, so that saving redraws nothing else. */
const DraftSave = ({ documentId }: { documentId: string }) => <SaveStatus info={useDocument(documentId).save} className="min-w-0" />;

function DraftText({ documentId, label, projectId, preferences, onReady }: {
  documentId: string;
  label: string;
  projectId: string;
  preferences: Preferences;
  /** Must keep its identity. */
  onReady(editor: TiptapEditor | null): void;
}) {
  const { doc, error, pull } = useDocument(documentId);
  const [trying, setTrying] = useState(false);
  if (doc) {
    return <QuietEditor doc={doc} label={label} preferences={preferences} projectId={projectId} extraExtensions={MARKS} onReady={onReady} />;
  }
  if (!error) return <p role="status" className="p-8 text-center text-sm text-ink-soft">Opening</p>;
  return (
    <div className="flex flex-col items-center gap-4 px-5 py-12 text-center">
      <p role="alert" className="text-pretty">{error}</p>
      <Button
        variant="outline" busy={trying}
        onClick={() => {
          setTrying(true);
          pull().catch(() => {}).finally(() => setTrying(false));
        }}
      >
        Try again
      </Button>
    </div>
  );
}

/** Where a compared block is now, counted from the top of the text in its pane. */
function boxOf(editor: TiptapEditor, pane: HTMLElement, index: number | null | undefined): Box | null {
  const start = index == null || editor.isDestroyed ? null : startOf(editor, index);
  const block = start === null ? null : editor.view.nodeDOM(start);
  if (!(block instanceof HTMLElement)) return null;
  const { top, bottom } = block.getBoundingClientRect();
  const above = pane.getBoundingClientRect().top - pane.scrollTop;
  return { top: top - above, bottom: bottom - above };
}

/** By its own width and not the window's: the chapters and a panel may be open beside it. */
function useNarrow(element: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const watch = new ResizeObserver(([{ contentRect }]) => setNarrow(contentRect.width < TWO_SIDES));
    if (element.current) watch.observe(element.current);
    return () => watch.disconnect();
  }, [element]);
  return narrow;
}
