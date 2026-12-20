"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import {
  useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent,
} from "react";
import { ChapterEdge } from "@/components/chapters/ChapterEdge";
import { Toolbar } from "@/components/editor/Toolbar";
import { usePreferences } from "@/components/settings/usePreferences";
import { Button, Sheet, useToast } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api, ApiError } from "@/lib/api";
import { closeCard, openCard, updateChecks } from "@/lib/checks/extension";
import { selectCommentAtCaret, startComment } from "@/lib/comments/extension";
import { hasUnsavedLocalText, syncLeftovers } from "@/lib/manuscript/local";
import { outline, spokenName, type Place } from "@/lib/outline";
import type { NodeKind, Preferences, Project, Section, ShortcutAction, ToolPanel as Tool, TreeNode } from "@/lib/types";
import { createCalm } from "./calm";
import { CheckCard } from "./CheckCard";
import { createDeparture, type Wait } from "./departure";
import { Opening } from "./Opening";
import { ChapterText, EmptyBook, PartChapters, type TextActions } from "./Page";
import { counted, DrawerNotice, SaveNotice, SaveSpeaker, WordCounts } from "./SaveState";
import { readLayout, shortcutFor, type Layout } from "./state";
import { TitleField } from "./TitleField";
import { loadPanels, needsPadding, toolButtonId, toolLabel, ToolContent, ToolPanel, type ToolProps } from "./ToolPanel";
import { FocusBar, TopBar } from "./TopBar";
import { TreeQueue, type Change } from "./tree-queue";
import { insideOf, moveNode, neighbourOf, newChapterParent, placeNode, putBack, removeNode, startNode } from "./tree-updates";
import styles from "./workspace.module.css";

interface WorkspaceProps {
  project: Project;
  tree: TreeNode[];
  preferences: Preferences;
  /** the chapter named in the address */
  asked: string | null;
}

const LAYOUT = "longhand:workspace";
const lastChapter = (projectId: string) => `longhand:last:${projectId}`;
const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is full or switched off. The next visit starts from the beginning, which is no loss.
  }
};

const never = () => () => {};
/** Room for rails beside the page, and room for two of them at once. */
const WIDE = "(width >= 64rem)";
const ROOMY = "(width >= 80rem)";
/** The checker takes a few hundred MB, which a phone should only give when asked. */
const PHONE = "(pointer: coarse) and (width < 48rem)";
function useMedia(media: string) {
  return useSyncExternalStore(
    useCallback((changed) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    }, [media]),
    () => window.matchMedia(media).matches,
  );
}

/** These work on the text, so on a small screen they leave it in view and lie below it. */
const BELOW_TEXT: (Tool | "chapters" | null)[] = ["search", "checks", "comments"];

/** A second click on the same row within this time, in ms, is a double click, which renames it. */
const DOUBLE_CLICK = 600;

/** What was open last is known only to this browser, so the server sends an empty desk instead of the wrong chapter. */
export function Workspace(props: WorkspaceProps) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser ? <Desk {...props} /> : <Opening />;
}

function Desk({ project, tree: sentTree, preferences: sentPreferences, asked }: WorkspaceProps) {
  const toast = useToast();
  const router = useRouter();
  const wide = useMedia(WIDE);
  const roomy = useMedia(ROOMY);
  const phone = useMedia(PHONE);

  const [queue] = useState(() => new TreeQueue(sentTree));
  const tree = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  const rows = useMemo(() => outline(tree), [tree]);
  const { prefs, save: savePreferences, preview: showPreferences } = usePreferences(sentPreferences);

  const [chosenId, setChosenId] = useState(() => startNode(sentTree, asked, recall(lastChapter(project.id))));
  const [layout, setLayout] = useState(() => readLayout(recall(LAYOUT)));
  const [sheet, setSheet] = useState<"chapters" | Tool | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const [find, setFind] = useState(0);
  const [versions, setVersions] = useState(0);
  const [wait, setWait] = useState<Wait>("none");
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restored, setRestored] = useState(0);

  const desk = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const text = useRef<TextActions | null>(null);
  const departure = useRef<ReturnType<typeof createDeparture> | null>(null);
  const changedHere = useRef(new Set<string>());
  const openedAt = useRef(0);
  const wroteBeforeRestoring = useRef(false);
  // A new book opens with the cursor in its first chapter.
  const wantsCursor = useRef(wide && sentTree.length === 1 && sentTree[0].wordCount === 0);

  // The chosen chapter can also be deleted in another window.
  const activeId = tree.some((node) => node.id === chosenId) ? chosenId : startNode(tree, null, null);
  const active = tree.find((node) => node.id === activeId) ?? null;
  const activeRow = rows.find((row) => row.id === activeId) ?? null;
  const textId = active && active.kind !== "part" ? active.id : null;
  const bookWords = tree.reduce((sum, node) => sum + node.wordCount, 0);
  const labelOf = (id: string) => `"${rows.find((row) => row.id === id)?.label ?? "This chapter"}"`;

  // ---- Arriving ----
  const refresh = useEffectEvent(() => router.refresh());
  useEffect(() => {
    void syncLeftovers();
    // Coming here with the Back button shows the page as it was left, before later changes to the book or the settings.
    refresh();
  }, []);
  useEffect(() => loadPanels(), []);
  useEffect(() => queue.seed(sentTree), [queue, sentTree]);
  useEffect(() => {
    // What was changed here is newer, even when it is saved by now: the page may have been read before that.
    const unchanged = Object.entries(sentPreferences).filter(([key]) => !changedHere.current.has(key));
    showPreferences(Object.fromEntries(unchanged) as Partial<Preferences>);
  }, [showPreferences, sentPreferences]);
  useEffect(() => {
    if (activeId) remember(lastChapter(project.id), activeId);
  }, [project.id, activeId]);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = 0;
  }, [activeId]);

  // ---- The text ----
  function focusText() {
    // On a touch screen the cursor would bring up the keyboard unasked.
    if (editor && wide) editor.commands.focus();
    else page.current?.focus({ preventScroll: true });
  }
  const onEditor = useCallback((next: TiptapEditor | null) => {
    setEditor(next);
    if (!next || !wantsCursor.current) return;
    wantsCursor.current = false;
    // The writer may have started naming the chapter in the list meanwhile.
    if (!document.activeElement?.closest("#chapters input")) next.commands.focus();
  }, []);
  const onText = useCallback((actions: TextActions | null) => {
    text.current = actions;
  }, []);
  const onWords = useCallback((id: string, count: number) => queue.setWords(id, count), [queue]);

  /** The open chapter first, because only that one can say why it could not be sent. */
  async function sendText() {
    await text.current?.flush();
    await syncLeftovers();
  }

  // Book details has the export buttons, and an export is made from the text the server has.
  const sendEverything = useEffectEvent(async () => {
    await sendText();
    if (await hasUnsavedLocalText()) throw new Error("Some chapters still hold text that was not sent.");
  });
  const goToDetails = useEffectEvent(() => router.push(`/projects/${project.id}/details`));
  const sayNotSent = useEffectEvent((error: unknown, openAnyway: () => void) => {
    const reason = error instanceof Error ? error.message : "";
    toast(`The server does not have your latest text, so an export would leave it out. ${reason}`.trim(), {
      tone: "error", action: { label: "Open anyway", run: openAnyway },
    });
  });
  useEffect(() => {
    const go = () => goToDetails();
    const made = createDeparture({ send: () => sendEverything(), go, refused: (error) => sayNotSent(error, go), show: setWait });
    departure.current = made;
    // Someone who went back to the shelf meanwhile must not be pulled to the details.
    return () => made.cancel();
  }, []);
  const openDetails = () => departure.current?.ask();

  /** Catches every link to the details here, the one in the goals panel included. */
  function onLink(event: MouseEvent) {
    const link = (event.target as Element).closest("a");
    if (!link?.pathname.endsWith("/details") || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openDetails();
  }

  /** Text typed while the server puts an older version back would end up in the middle of it. */
  function onRestoring(busy: boolean) {
    setRestoringId(busy ? textId : null);
    if (busy) wroteBeforeRestoring.current = !!document.activeElement?.closest(".manuscript");
    // Browsers may drop the focus from a text that can't be edited.
    else if (wroteBeforeRestoring.current && editor && !editor.isDestroyed && document.activeElement === document.body) {
      editor.commands.focus();
    }
  }
  async function onRestored() {
    // Another chapter may have been opened meanwhile. This one fetches its text when it is opened again.
    if (text.current?.nodeId !== textId) return;
    await text.current?.pull();
    wantsCursor.current = wroteBeforeRestoring.current;
    setRestored((n) => n + 1);
  }

  function choose(id: string, withCursor: boolean) {
    wantsCursor.current = withCursor && wide;
    setChosenId(id);
    const address = new URL(window.location.href);
    address.searchParams.set("node", id);
    window.history.replaceState(null, "", address);
  }
  function open(id: string, withCursor = true) {
    setSheet(null);
    const again = Date.now() - openedAt.current < DOUBLE_CLICK;
    openedAt.current = Date.now();
    if (id !== activeId) choose(id, withCursor);
    // A part has no text to go to, so the focus stays in the list.
    else if (withCursor && !again && textId) focusText();
  }

  // ---- Changing the tree ----
  const readTree = () => api<TreeNode[]>(`/api/projects/${project.id}/nodes`);
  const reread = () => void queue.run({ send: readTree, settle: (_, fresh) => fresh }).catch(() => {});

  async function change<T>(failure: string, what: Change<T>, then?: (answer: T) => void) {
    let answer: T;
    try {
      answer = await queue.run(what);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Something went wrong.";
      toast(`${failure} ${reason}`, { tone: "error", action: { label: "Try again", run: () => void change(failure, what, then) } });
      // The server knows something we don't, such as a change from another window.
      if (!(error instanceof ApiError && error.code === "offline")) reread();
      return;
    }
    then?.(answer);
  }

  function create(input: { kind: NodeKind; section: Section; parentId: string | null; index?: number }, withCursor = false) {
    void change(`The ${input.kind} was not added.`, {
      send: () => api<TreeNode>(`/api/projects/${project.id}/nodes`, { body: { ...input, projectId: project.id, title: "" } }),
      settle: (known, node) => placeNode(known, node, node.position),
    }, (node) => {
      // Not `open`: the chapter list is still naming the new row, on a small screen inside its drawer.
      if (node.kind !== "part") choose(node.id, withCursor);
    });
  }
  const addChapter = (parentId: string | null) => create({ kind: "chapter", section: "body", parentId }, true);

  function rename(id: string, title: string) {
    const named = (to: string) => (known: TreeNode[]) => known.map((node) => (node.id === id ? { ...node, title: to } : node));
    void change(`The title "${title}" was not saved.`, {
      show: named(title),
      send: () => api<TreeNode>(`/api/nodes/${id}`, { method: "PATCH", body: { title }, keepalive: true }),
      settle: (known, node) => named(node.title)(known),
    });
  }

  function move(id: string, place: Place) {
    void change(`${labelOf(id)} was not moved.`, {
      show: (known) => moveNode(known, id, place),
      send: () => api<TreeNode[]>(`/api/nodes/${id}/move`, { body: place }),
      settle: (_, fresh) => fresh,
    });
  }

  function duplicate(id: string) {
    const name = labelOf(id);
    void change(`${name} was not duplicated.`, {
      send: async () => {
        await sendText();
        return api<TreeNode[]>(`/api/nodes/${id}/duplicate`, { method: "POST" });
      },
      settle: (_, fresh) => fresh,
    }, () => toast(`Duplicated ${name}`));
  }

  function remove(id: string) {
    const name = labelOf(id);
    const inside = insideOf(tree, id);
    const removed = tree.filter((node) => inside.has(node.id));
    const openId = activeId && inside.has(activeId) ? activeId : null;
    // A deleted chapter takes no more text, so its last words go first. They leave now, while the chapter is still open.
    const flush = openId ? text.current?.flush : undefined;
    let sent: Promise<void> | undefined = flush?.();
    sent?.catch(() => {});

    if (openId) {
      const next = neighbourOf(tree, id);
      if (next) choose(next.id, false);
    }
    const without = (known: TreeNode[]) => removeNode(known, id);
    void change(`${name} was not deleted.`, {
      show: without,
      send: async () => {
        await (sent ?? flush?.());
        sent = undefined;
        await syncLeftovers();
        return api(`/api/nodes/${id}`, { method: "PATCH", body: { deleted: true } });
      },
      settle: without,
    }, () => toast(`Deleted ${name}`, { action: { label: "Undo", run: () => restore(id, name, removed, openId) } }));
  }

  function restore(id: string, name: string, removed: TreeNode[], openId: string | null) {
    void change(`${name} was not brought back.`, {
      show: (known) => putBack(known, removed),
      send: async () => {
        await api(`/api/nodes/${id}`, { method: "PATCH", body: { deleted: false } });
        return readTree().catch(() => null);
      },
      settle: (known, fresh) => fresh ?? putBack(known, removed),
    }, () => {
      if (openId) choose(openId, true);
    });
  }

  // ---- Panels ----
  function arrange(change: Partial<Layout>) {
    const next = { ...layout, ...change };
    setLayout(next);
    remember(LAYOUT, JSON.stringify(next));
  }
  const tool = wide ? layout.panel : null;
  // With less room an open panel takes the chapter list's place.
  const chaptersShown = layout.chapters && (roomy || !tool);

  /** A comment is opened from the text, or puts the cursor in its own box, so it does not take the focus to the panel. */
  function openTool(next: Tool, withFocus = true) {
    setFocusMode(false);
    if (wide) arrange({ panel: next, lastPanel: next });
    else setSheet(next);
    setArrivals(withFocus ? arrivals + 1 : 0);
    if (next === "search") setFind(find + 1);
  }
  function closeTool() {
    const hadFocus = document.getElementById("tools")?.contains(document.activeElement);
    const button = tool && document.getElementById(toolButtonId(tool));
    arrange({ panel: null });
    if (hadFocus) button?.focus();
  }
  const toggleTool = (next: Tool) => (next === tool ? closeTool() : openTool(next));

  const onShowComments = useEffectEvent(({ id }: { id: string | null }) => {
    // In focus mode a click in the text is only a click in the text.
    if (!id || !focusMode) openTool("comments", false);
  });
  useEffect(() => {
    if (!editor) return;
    const show = (asked: { id: string | null }) => onShowComments(asked);
    editor.on("showComments", show);
    return () => void editor.off("showComments", show);
  }, [editor]);

  const { dictionary, ignoredRules, underlineChecks } = prefs;
  const writing = underlineChecks && !phone;
  // In focus mode a click is only a click. A drawer would cover the card, so there the drawer wins.
  const cards = !focusMode && !sheet;
  useEffect(() => {
    if (editor) updateChecks(editor, { writing, cards, dictionary, ignoredRules });
  }, [editor, writing, cards, dictionary, ignoredRules]);

  function toggleChapters() {
    if (!wide) return setSheet("chapters");
    if (focusMode) {
      setFocusMode(false);
      return arrange({ chapters: true });
    }
    if (chaptersShown) {
      if (document.getElementById("chapters")?.contains(document.activeElement)) focusText();
      arrange({ chapters: false });
    } else {
      arrange({ chapters: true, ...(!roomy && { panel: null }) });
    }
  }

  function enterFocusMode() {
    setSheet(null);
    setFocusMode(true);
    focusText();
  }
  function leaveFocusMode() {
    setFocusMode(false);
    if (!document.activeElement?.closest(".manuscript")) focusText();
  }

  const onPreferences = (patch: Partial<Preferences>) => {
    Object.keys(patch).forEach((key) => changedHere.current.add(key));
    void savePreferences(patch).then((saved) => {
      if (!saved) toast("Could not save that change, so it was undone. Try again.", { tone: "error" });
    });
  };

  // ---- Keys ----
  async function saveVersion() {
    if (!textId || !text.current) return;
    try {
      await text.current.flush();
      await api(`/api/documents/${textId}/versions`, { body: { name: "Saved by you" } });
      setVersions((n) => n + 1);
      toast("Saved this version");
    } catch (error) {
      toast(`This version was not saved. ${error instanceof Error ? error.message : "Try again."}`, { tone: "error" });
    }
  }
  const run: Record<ShortcutAction, () => void> = {
    focusMode: () => (focusMode ? leaveFocusMode() : enterFocusMode()),
    search: () => openTool("search"),
    newChapter: () => addChapter(newChapterParent(tree, activeId)),
    saveVersion: () => void saveVersion(),
    toggleChapters,
    toggleTools: () => (tool && !focusMode ? closeTool() : openTool(layout.lastPanel)),
    sceneBreak: () => {
      if (editor?.isEditable) editor.chain().focus().insertSceneBreak().run();
    },
    comment: () => {
      const inText = document.activeElement?.closest(".manuscript");
      if (inText && editor && startComment(editor)) return;
      // With nothing selected, the panel shows the comment the caret is in, or says how to add one.
      if (inText && editor) selectCommentAtCaret(editor);
      openTool("comments");
    },
    checkWord: () => {
      if (editor && !openCard(editor)) toast("There is no underlined word at the cursor.");
    },
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : document.body;
    if (event.isComposing || document.querySelector("dialog:modal")) return;
    if (event.key === "Escape") {
      if (editor && closeCard(editor)) {
        event.preventDefault();
        event.stopPropagation();
        editor.view.focus();
        return;
      }
      // A menu or the link form that is open closes first. The place for toasts is a popover too, and always open.
      if (focusMode && !document.querySelector('[role="menu"]:popover-open') && !target.closest(".editor-popover")) leaveFocusMode();
      return;
    }
    const action = shortcutFor(event, prefs.shortcuts, target.closest(".manuscript") !== null);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run[action]();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, []);

  // ---- Calm ----
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    // Set on the element itself: typing must not draw anything.
    const calm = createCalm((on) => void element.toggleAttribute("data-calm", on));
    const stopped = new AbortController();
    const { signal } = stopped;
    const from = (event: Event) => event.target as Element;
    element.addEventListener("input", (event) => { if (from(event).closest("main")) calm.typed(); }, { signal });
    element.addEventListener("pointermove", (event) => calm.moved(event.screenX, event.screenY), { signal });
    element.addEventListener("pointerdown", () => calm.wake(), { signal });
    element.addEventListener("focusin", (event) => {
      if (from(event).closest("[data-fades], .editor-toolbar-row")) calm.wake();
    }, { signal });
    return () => {
      stopped.abort();
      calm.stop();
    };
  }, []);

  const sheetBelow = !wide && BELOW_TEXT.includes(sheet);
  const sheetTitle = sheet && sheet !== "chapters" ? toolLabel(sheet) : "Tools";

  const chapters = (
    <ChapterEdge
      tree={tree} activeId={activeId} onOpen={open} onCreate={create} onRename={rename}
      onMove={move} onDuplicate={duplicate} onDelete={remove}
    />
  );
  const tools: ToolProps = {
    project: { ...project, wordCount: bookWords },
    tree, editor, activeId, textId, find, versions, onPreferences, sendText,
    preferences: prefs,
    onOpenHit(id) {
      // The panel goes on searching in that chapter, so it stays open. The hit that had the focus is gone.
      if (id !== activeId) choose(id, false);
      if (wide) setFind(find + 1);
      else page.current?.focus({ preventScroll: true });
    },
    async onReplaced(ids) {
      if (textId && ids.includes(textId)) await text.current?.pull().catch(() => {});
      reread();
    },
    onRestoring, onRestored,
  };
  const counts = active && textId
    ? <WordCounts nodeId={textId} stored={active.wordCount} elsewhere={bookWords - active.wordCount} />
    : `${counted(bookWords)} in the book`;
  const drawerNotice = textId && <DrawerNotice key={textId} nodeId={textId} />;
  const sheetWidth = `calc(${Math.round(prefs.fontSize * prefs.pageWidth * 0.56)}px + 2 * clamp(1.25rem, 6vw, 5rem))`;

  return (
    <div ref={desk} className={cx(styles.desk, focusMode && styles.focused, sheetBelow && styles.shared, "flex h-dvh flex-col overflow-clip")} onClickCapture={onLink}>
      <a
        href="#page"
        onClick={(event) => { event.preventDefault(); focusText(); }}
        className="sr-only rounded-sm bg-raised px-3 py-2 text-sm font-medium shadow-float focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-40"
      >
        Skip to the text
      </a>
      {focusMode ? <FocusBar textId={textId} onLeave={leaveFocusMode} /> : (
        <TopBar
          projectId={project.id} title={project.title} textId={textId} counts={counts}
          chaptersShown={wide ? chaptersShown : sheet === "chapters"} tool={tool}
          onChapters={toggleChapters} onTool={toggleTool} onFocusMode={enterFocusMode}
          onDetails={openDetails}
        />
      )}
      {textId && <SaveNotice nodeId={textId} />}
      {textId && <SaveSpeaker key={textId} nodeId={textId} />}

      <div role="status">
        {wait !== "none" && (
          <div className="fixed top-12 right-2 z-40 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-x-2 rounded-md border border-line bg-raised py-2 pr-2 pl-4 text-sm shadow-float">
            <p className="py-1 pr-2">
              {wait === "short" ? "Sending your latest text first" : "Your latest text is still on its way. An export would leave it out."}
            </p>
            {wait === "long" && (
              <>
                <Button variant="quiet" size="sm" className="max-lg:h-11" onClick={() => departure.current?.goAnyway()}>Open anyway</Button>
                <Button variant="quiet" size="sm" className="max-lg:h-11" onClick={() => departure.current?.cancel()}>Stay here</Button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {wide && (
          <div id="chapters" hidden={focusMode || !chaptersShown} className="w-72 shrink-0 bg-rail">
            <div data-fades className="h-full">{chapters}</div>
          </div>
        )}

        <main ref={page} id="page" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto outline-none">
          <div className="flex min-h-full justify-center">
            <div className={styles.sheet} style={{ "--sheet": sheetWidth } as CSSProperties}>
              <h1 className="sr-only">{activeRow ? `${spokenName(activeRow)}, ${project.title}` : project.title}</h1>
              {active && activeRow ? (
                <>
                  {textId && (
                    <div className={cx("z-10 md:sticky md:top-0 md:bg-page md:py-1", "print:hidden", sheetBelow && "max-md:hidden")}>
                      <Toolbar editor={editor} items={prefs.toolbar} projectId={project.id} />
                    </div>
                  )}
                  <div className="mx-auto max-w-[42rem] px-5 pt-[clamp(1.5rem,5vw,4rem)]">
                    <TitleField
                      key={active.id} title={active.title} fallback={activeRow.label}
                      onRename={(title) => rename(active.id, title)} onEnter={() => editor?.commands.focus("start")}
                    />
                    <p className="mt-2 text-center text-sm text-ink-soft tabular-nums lg:hidden print:hidden">{counts}</p>
                  </div>
                  {textId ? (
                    <ChapterText
                      key={textId} nodeId={textId} label={spokenName(activeRow)} projectId={project.id} preferences={prefs}
                      editable={restoringId !== textId} restored={restored}
                      onEditor={onEditor} onText={onText} onWords={onWords}
                    />
                  ) : (
                    <PartChapters part={activeRow} rows={rows} onOpen={open} onAdd={() => addChapter(active.id)} />
                  )}
                </>
              ) : (
                <EmptyBook onAdd={() => addChapter(null)} />
              )}
            </div>
            {!tool && !focusMode && <div aria-hidden="true" className={styles.table} />}
          </div>
        </main>

        {tool && (
          <aside id="tools" aria-labelledby="tool-title" hidden={focusMode} className="w-80 shrink-0 bg-rail">
            <div data-fades className="h-full">
              <ToolPanel tool={tool} arrivals={arrivals} onClose={closeTool} {...tools} />
            </div>
          </aside>
        )}
      </div>

      {editor && (
        <CheckCard editor={editor} preferences={prefs} onPreferences={onPreferences} onAllChecks={() => openTool("checks")} />
      )}

      {!wide && (
        <>
          <Sheet open={sheet === "chapters"} onClose={() => setSheet(null)} side="left" title={project.title} padded={false}>
            {sheet === "chapters" && <>{drawerNotice}{chapters}</>}
          </Sheet>
          <Sheet
            open={sheet !== null && sheet !== "chapters" && !sheetBelow} onClose={() => setSheet(null)} side="right"
            title={sheetTitle} padded={!!sheet && sheet !== "chapters" && needsPadding(sheet)}
          >
            {sheet && sheet !== "chapters" && !sheetBelow && <>{drawerNotice}<ToolContent tool={sheet} {...tools} /></>}
          </Sheet>
          {/* Search puts the cursor in its own field. */}
          <Sheet open={sheetBelow} onClose={() => setSheet(null)} side="bottom" focusOnOpen={sheet !== "search"} title={sheetTitle}>
            {sheet && sheet !== "chapters" && sheetBelow && <ToolContent tool={sheet} {...tools} />}
          </Sheet>
        </>
      )}
    </div>
  );
}
