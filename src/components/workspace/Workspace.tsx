"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition,
  type ComponentProps, type CSSProperties, type MouseEvent
} from "react";
import { ChapterEdge } from "@/components/chapters/ChapterEdge";
import { DeletedDraft } from "@/components/drafts/DeletedDraft";
import type { DraftResult } from "@/components/drafts/draft-list";
import { DraftSwitcher } from "@/components/drafts/DraftSwitcher";
import { useLiveNodes } from "@/components/outline/useLiveNodes";
import { useWaitingOutlineText } from "@/components/outline/useWaitingOutlineText";
import { toEndOfText } from "@/components/editor/Editor";
import { Toolbar } from "@/components/editor/Toolbar";
import { usePreferences } from "@/components/settings/usePreferences";
import { Button, closeInner, Sheet, useToast } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api, ApiError } from "@/lib/api";
import { closeCard, openCard, updateChecks } from "@/lib/checks/extension";
import { selectCommentAtCaret, startComment } from "@/lib/comments/extension";
import { matches } from "@/lib/editor/shortcuts";
import { sessions } from "@/lib/manuscript/browser";
import { hasUnsavedLocalText, syncLeftovers } from "@/lib/manuscript/local";
import { outline, spokenName, type Place } from "@/lib/outline";
import {
  TEXT_KINDS, type EntryKind, type NodeKind, type Preferences, type Project, type Section, type ShortcutAction, type ToolPanel as Tool, type TreeNode,
} from "@/lib/types";
import { createCalm } from "./calm";
import { CheckCard } from "./CheckCard";
import { createDeparture, type Wait } from "./departure";
import { watchKeyboard } from "./keyboard";
import { hasPlace, keepPlace, lineInSight, putLine, type Line } from "./last-place";
import { Opening } from "./Opening";
import { ReadAloudBar } from "./ReadAloudBar";
import { ChapterText, DraftGate, EmptyBook, Neighbours, PartChapters, Waiting, type TextActions } from "./Page";
import { DrawerNotice, SaveNotice, SaveState, SaveTrouble, Saving } from "./SaveState";
import { OUTLINE_KEYS, readLayout, recall, remember, shortcutFor, type Layout, type Panel } from "./state";
import { TitleField } from "./TitleField";
import {
  CompareView, EntryView, loadPanels, needsPadding, OutlineView, Safe, toolButtonId, toolLabel, ToolContent, ToolPanel, type ToolProps,
} from "./ToolPanel";
import { BottomBar, FocusBar, LiveSprint, MoreTools, TopBar, type Place as BarPlace } from "./TopBar";
import { TreeQueue, type Change } from "./tree-queue";
import { insideOf, moveNode, neighbourOf, newChapterPlace, placeNode, putBack, removeNode, startNode } from "./tree-updates";
import { createAddressBar, readAddress, TEXT, type Address, type WorkspaceView } from "./view";
import styles from "./workspace.module.css";

interface WorkspaceProps {
  project: Project;
  tree: TreeNode[];
  preferences: Preferences;
}

const LAYOUT = "longhand:workspace";
const lastChapter = (projectId: string) => `longhand:last:${projectId}`;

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

type Drawer = "chapters" | "more" | Panel;
/** A step in the browser's history for what lies over the text, at the same address, so that Back has something to take away. */
const drawerStep = {
  /**
   * Only the entry one is on can be written, so what changes the address over a drawer is owed to the page's own entry below.
   * shortcut: forgotten by a reload after moving on from the drawer, keep it in sessionStorage if that matters.
   */
  owed: new Map<number, string>(),
  state: () => history.state as { drawer?: boolean; page?: number } | null,
  isTop: () => drawerStep.state()?.drawer === true,
  add() {
    if (this.isTop()) return;
    const page = Math.random();
    history.replaceState({ page }, "");
    history.pushState({ drawer: true, page }, "");
  },
  /** The address of this step is the one the page below should have. */
  owe(page = drawerStep.state()?.page) {
    if (page === undefined) return;
    this.owed.set(page, location.search);
    if (!this.isTop()) history.replaceState({ drawer: true, page }, "");
  },
  /** What is owed to the entry one is on now. */
  due() {
    const { drawer, page } = drawerStep.state() ?? {};
    return drawer || page === undefined ? undefined : drawerStep.owed.get(page);
  },
  settle() {
    const search = drawerStep.due();
    if (search === undefined) return;
    drawerStep.owed.delete(drawerStep.state()!.page!);
    history.replaceState(null, "", location.pathname + search);
  },
};
/** These work on the text, so on a small screen they leave it in view and lie below it. */
const BELOW_TEXT: (Drawer | null)[] = ["search", "checks", "comments"];

/** These belong to the open text. */
const IN_TEXT: ShortcutAction[] = ["saveVersion", "sceneBreak", "comment", "checkWord"];

/** A second click on the same row within this time, in ms, is a double click, which renames it. */
const DOUBLE_CLICK = 600;

/** What was open last is known only to this browser, so the server sends an empty desk instead of the wrong chapter. */
export function Workspace(props: WorkspaceProps) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser ? <Desk {...props} /> : <Opening />;
}

/** The chapter list with the words that are being typed. Only this redraws with them, and the list puts that off while keys come. */
function LiveChapters(edge: Omit<ComponentProps<typeof ChapterEdge>, "live">) {
  return <ChapterEdge {...edge} live={useLiveNodes(edge.tree)} />;
}

const focusLost = () => !document.activeElement || document.activeElement === document.body;

function Desk({ project: sentProject, tree: sentTree, preferences: sentPreferences }: WorkspaceProps) {
  const toast = useToast();
  const router = useRouter();
  const wide = useMedia(WIDE);
  const roomy = useMedia(ROOMY);
  const phone = useMedia(PHONE);

  const [queue] = useState(() => new TreeQueue(sentTree));
  const tree = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  const rows = useMemo(() => outline(tree), [tree]);
  const { prefs, save: savePreferences, preview: showPreferences } = usePreferences(sentPreferences);

  // A book's target can be changed in the goals. The page that is sent next has it.
  const [target, setTarget] = useState<{ words: number | null; of: Project } | null>(null);
  const project = target?.of === sentProject ? { ...sentProject, targetWords: target.words } : sentProject;

  // Next's hook also hears of links to another chapter of this book.
  const params = useSearchParams().toString();
  const [bar] = useState(() => createAddressBar(`/projects/${project.id}`, params && `?${params}`));
  const search = useSyncExternalStore(
    useCallback((changed: () => void) => {
      // After a reload with a drawer open, what it owed is known only from its step.
      if (drawerStep.isTop()) drawerStep.owe();
      window.addEventListener("popstate", drawerStep.settle);
      const stop = bar.subscribe(changed);
      return () => {
        window.removeEventListener("popstate", drawerStep.settle);
        stop();
      };
    }, [bar]),
    // Next's router hears of Back first and draws at once, so what is owed counts before it is settled.
    () => drawerStep.due() ?? bar.get(),
  );
  const address = useMemo(() => readAddress(search), [search]);
  const { view } = address;
  const inText = view.type === "text";
  /** What an address without a chapter shows. */
  const [startId] = useState(() => startNode(sentTree, null, recall(lastChapter(project.id))));
  /** The server has been asked again since this page was opened, so what is not in the tree is not in the book. */
  const [fresh, setFresh] = useState(false);
  const [, startRefresh] = useTransition();
  const [layout, setLayout] = useState(() => readLayout(recall(LAYOUT)));
  const [sheet, setSheet] = useState<Drawer | null>(null);
  const [focusAsked, setFocusMode] = useState(false);
  const [reading, setReading] = useState(false);
  const focusMode = focusAsked && inText;
  /** The character or note being edited. Any other one is open for reading. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [typingTitle, setTypingTitle] = useState(false);
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const [find, setFind] = useState(0);
  const [selectedText, setSelectedText] = useState("");
  const [versions, setVersions] = useState(0);
  const [wait, setWait] = useState<Wait>("none");
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restored, setRestored] = useState(0);

  const desk = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const viewPage = useRef<HTMLElement>(null);
  const title = useRef<{ save(): void }>(null);
  /** The part of the details that was asked for, such as "#deleted-chapters". */
  const detailsPart = useRef("");
  const departure = useRef<ReturnType<typeof createDeparture> | null>(null);
  const changedHere = useRef(new Set<string>());
  const openedAt = useRef(0);
  const wroteBeforeRestoring = useRef(false);

  // Any chapter can also be deleted in another window, and an old address can name one that is gone.
  const has = (id: string | null) => tree.some((node) => node.id === id && node.kind !== "plot");
  const gone = address.nodeId !== null && !has(address.nodeId);
  const activeId = gone ? null : address.nodeId ?? (has(startId) ? startId : startNode(tree, null, null));
  const active = tree.find((node) => node.id === activeId) ?? null;
  const activeRow = rows.find((row) => row.id === activeId) ?? null;
  const textNode = active && TEXT_KINDS.includes(active.kind) ? active : null;
  const documentId = textNode && (address.draftId ?? textNode.documentId);
  const isPrimary = documentId !== null && documentId === textNode?.documentId;
  const bookWords = tree.reduce((sum, node) => sum + node.wordCount, 0);
  // A new book opens with the cursor in its first chapter, and a chapter that was open before with the cursor where it was.
  const [cursorAtStart] = useState(() => wide && ((sentTree.length === 1 && sentTree[0].wordCount === 0) || hasPlace(documentId)));
  const wantsCursor = useRef(cursorAtStart);
  /** The next text that opens is about to be scrolled to a match. */
  const toMatch = useRef(false);
  /** For answers that arrive after something else was opened. */
  const shown = useRef({ activeId, documentId });
  useLayoutEffect(() => { shown.current = { activeId, documentId }; });
  const labelOf = (id: string) => `"${rows.find((row) => row.id === id)?.label ?? "This chapter"}"`;

  // ---- Arriving ----
  const refresh = useEffectEvent(() => startRefresh(() => {
    router.refresh();
    setFresh(true);
  }));
  useEffect(() => {
    void syncLeftovers();
    // Coming here with the Back button shows the page as it was left, before later changes to the book or the settings.
    refresh();
  }, []);
  useEffect(() => loadPanels(), []);
  useWaitingOutlineText(project.id, queue);
  useEffect(() => queue.seed(sentTree), [queue, sentTree]);
  useEffect(() => {
    // What was changed here is newer, even when it is saved by now: the page may have been read before that.
    const unchanged = Object.entries(sentPreferences).filter(([key]) => !changedHere.current.has(key));
    showPreferences(Object.fromEntries(unchanged) as Partial<Preferences>);
  }, [showPreferences, sentPreferences]);
  useEffect(() => {
    if (activeId) remember(lastChapter(project.id), activeId);
  }, [project.id, activeId]);
  const onGone = useEffectEvent(() => {
    // The tree that came with the fresh page may not be drawn yet.
    if (queue.getSnapshot().some((node) => node.id === address.nodeId && node.kind !== "plot")) return;
    // The drafts in a comparison went with their chapter.
    go({ nodeId: null, draftId: null, view: view.type === "compare" ? TEXT : view }, true);
    if (inText || view.type === "compare") toast("That chapter is not in this book any more, so this is another one.");
  });
  useEffect(() => {
    if (gone && fresh) onGone();
  }, [gone, fresh, address]);
  useEffect(() => (desk.current ? watchKeyboard(desk.current) : undefined), []);

  // ---- Where the writer is ----
  /** How far the text was scrolled, kept while something else is in its place. */
  const place = useRef<{ text: string | null; top: number }>({ text: null, top: 0 });
  /** The same for each draft, with the cursor, kept in this browser. */
  const lastPlace = useRef<ReturnType<typeof keepPlace> | null>(null);
  const text = useRef<TextActions | null>(null);
  const textKey = documentId ?? activeId;
  useLayoutEffect(() => {
    if (place.current.text !== textKey) place.current = { text: textKey, top: 0 };
    if (inText && page.current) page.current.scrollTop = place.current.top;
    if (inText) lastPlace.current?.show();
  }, [inText, textKey]);

  /** The writer's line, while the page around it gets another width. */
  const heldLine = useRef<Line | null>(null);
  function holdLine() {
    if (editor && page.current && inText) heldLine.current = lineInSight(editor, page.current);
  }
  useLayoutEffect(() => {
    if (heldLine.current && editor && page.current) putLine(editor, page.current, heldLine.current);
    heldLine.current = null;
  });

  // On a phone or tablet Back closes what is open in a drawer, then the drawer or focus mode, and only then leaves the book.
  const covered = !wide && (sheet !== null || focusMode);
  useEffect(() => {
    if (!covered) return;
    drawerStep.add();
    const onBack = () => {
      if (drawerStep.isTop()) return;
      if (closeInner()) {
        drawerStep.add();
        return;
      }
      setSheet(null);
      setFocusMode(false);
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, [covered, search]);
  // Closed in another way, its step goes too. Not on the way to another page, which has its own step by then.
  useEffect(() => {
    if (!covered && drawerStep.isTop()) history.back();
  }, [covered]);

  const viewKey = inText ? "text" : view.type;
  // Reading stops with the chapter, the draft or the view it was started in.
  const readPlace = `${documentId}|${viewKey}`;
  const [readPlaceSeen, setReadPlaceSeen] = useState(readPlace);
  if (readPlaceSeen !== readPlace) {
    setReadPlaceSeen(readPlace);
    setReading(false);
  }
  const lastView = useRef(viewKey);
  /** Where the focus goes with the text: to this element, if it is there, or to the text itself. */
  const returnTo = useRef<string | null>(null);
  const arrive = useEffectEvent(() => {
    if (!inText) {
      if (!viewPage.current?.contains(document.activeElement)) viewPage.current?.focus({ preventScroll: true });
      return;
    }
    const row = returnTo.current === null ? null : document.getElementById(returnTo.current);
    if (row) row.focus();
    else if (returnTo.current !== null || focusLost()) {
      if (editor && !editor.isDestroyed && wide) editor.commands.focus(null, { scrollIntoView: false });
      else page.current?.focus({ preventScroll: true });
    }
    returnTo.current = null;
  });
  useEffect(() => {
    if (lastView.current === viewKey) return;
    lastView.current = viewKey;
    arrive();
  }, [viewKey]);

  // What is opened from a drawer takes the place of the drawer's own step in the history.
  const go = useCallback((change: Partial<Address>, replace = false) => {
    lastPlace.current?.leave();
    const over = drawerStep.isTop();
    const step = drawerStep.state()?.page;
    bar.go({ ...readAddress(bar.get()), ...change }, replace || over);
    if (replace && over) drawerStep.owe(step);
  }, [bar]);
  function show(next: WorkspaceView, replace = false) {
    setSheet(null);
    if (next.type !== "text") setFocusMode(false);
    go({ view: next }, replace);
  }
  function showText(focusId = "") {
    returnTo.current = focusId;
    show(TEXT);
  }
  const toggleOutline = () => (view.type === "outline" ? showText() : show({ type: "outline" }));

  const openEntry = useCallback((kind: EntryKind, id: string, { editing }: { editing: boolean }) => {
    setSheet(null);
    setFocusMode(false);
    setEditingId(editing ? id : null);
    go({ view: { type: "entry", kind, id } });
  }, [go]);
  const onOpenCharacter = useCallback((id: string, options: { editing: boolean }) => openEntry("character", id, options), [openEntry]);
  const onOpenNote = useCallback((id: string, options: { editing: boolean }) => openEntry("note", id, options), [openEntry]);

  // ---- Drafts ----
  const openDraft = (id: string) => {
    if (id !== documentId) wantsCursor.current = wide;
    else returnTo.current = "";
    setSheet(null);
    go({ nodeId: activeId, draftId: id === textNode?.documentId ? null : id, view: TEXT });
  };
  const compare = (left: string, right: string) => {
    setSheet(null);
    // With a panel beside them, most screens have room for only one of the two drafts.
    arrange({ panel: null });
    setFocusMode(false);
    go({ nodeId: activeId, view: { type: "compare", left, right } });
  };
  /** Another draft may be the primary one now. The one that is open stays open. */
  function onDrafts({ node }: DraftResult) {
    const put = (known: TreeNode[]) =>
      known.map((n) => (n.id === node.id ? { ...n, documentId: node.documentId, wordCount: node.wordCount } : n));
    const now = shown.current;
    queue.setWords(node.id, node.wordCount);
    void queue.run({ reads: true, show: put, send: async () => node, settle: put }).catch(() => {});
    if (node.id === now.activeId && now.documentId) {
      go({ nodeId: node.id, draftId: now.documentId === node.documentId ? null : now.documentId }, true);
    }
  }
  /** Another window may have made another draft the primary one. The address then names the open one, so that it stays. */
  const keepDraft = useEffectEvent((before: TreeNode[], after: TreeNode[]) => {
    const now = readAddress(bar.get());
    if (now.draftId) return;
    const nodeId = now.nodeId ?? shown.current.activeId;
    const primary = (known: TreeNode[]) => known.find(({ id }) => id === nodeId)?.documentId;
    const draftId = primary(before);
    if (draftId && primary(after) && primary(after) !== draftId) go({ nodeId, draftId }, true);
  });
  useEffect(() => {
    let before = queue.getSnapshot();
    return queue.subscribe(() => {
      const after = queue.getSnapshot();
      keepDraft(before, after);
      before = after;
    });
  }, [queue]);

  // ---- The text ----
  function focusText() {
    // On a touch screen the cursor would bring up the keyboard unasked.
    if (editor && wide) editor.commands.focus();
    else page.current?.focus({ preventScroll: true });
  }
  const onEditor = useCallback((next: TiptapEditor | null, id: string) => {
    setEditor(next);
    lastPlace.current?.stop();
    lastPlace.current = next && page.current && keepPlace(next, id, page.current, { fresh: toMatch.current });
    if (!next) return;
    toMatch.current = false;
    if (!wantsCursor.current) return;
    wantsCursor.current = false;
    // The writer may have started naming the chapter in the list meanwhile.
    if (!document.activeElement?.closest("#chapters input")) next.commands.focus(null, { scrollIntoView: false });
  }, []);
  const onText = useCallback((actions: TextActions | null) => {
    text.current = actions;
  }, []);
  // Only a primary draft counts for the book.
  const onWords = useCallback((id: string, count: number) => {
    const node = queue.getSnapshot().find((known) => known.documentId === id);
    if (node) queue.setWords(node.id, count);
  }, [queue]);

  function onDraftMissing() {
    go({ draftId: null }, true);
    if (inText) toast("That draft is not here any more, so this is the primary draft.");
  }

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
  const goToDetails = useEffectEvent(() => router.push(`/projects/${project.id}/details${detailsPart.current}`));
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
  function openDetails(part = "") {
    detailsPart.current = part;
    departure.current?.ask();
  }

  /** Catches every link to the details here, the one in the goals panel included. */
  function onLink(event: MouseEvent) {
    const link = (event.target as Element).closest("a");
    if (!link?.pathname.endsWith("/details") || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openDetails(link.hash);
  }

  /** Text typed while the server puts an older version back would end up in the middle of it. */
  function onRestoring(busy: boolean) {
    setRestoringId(busy ? documentId : null);
    if (busy) wroteBeforeRestoring.current = !!document.activeElement?.closest(".manuscript");
    // Browsers may drop the focus from a text that can't be edited.
    else if (wroteBeforeRestoring.current && editor && !editor.isDestroyed && document.activeElement === document.body) {
      editor.commands.focus();
    }
  }
  async function onRestored() {
    // Another chapter may have been opened meanwhile. This one fetches its text when it is opened again.
    if (text.current?.documentId !== documentId) return;
    await text.current?.pull();
    wantsCursor.current = wroteBeforeRestoring.current;
    setRestored((n) => n + 1);
  }

  function choose(id: string, withCursor: boolean) {
    wantsCursor.current = withCursor && wide;
    go({ nodeId: id, draftId: null, view: TEXT });
  }
  function open(id: string, withCursor = true) {
    setSheet(null);
    const again = Date.now() - openedAt.current < DOUBLE_CLICK;
    openedAt.current = Date.now();
    if (id !== activeId) choose(id, withCursor);
    else if (!inText) showText();
    // An act or a part has no text to go to, so the focus stays in the list.
    else if (withCursor && !again && textNode) focusText();
  }

  // ---- Changing the tree ----
  const readTree = () => api<TreeNode[]>(`/api/projects/${project.id}/nodes`);
  const reread = () => void queue.run({ reads: true, send: readTree, settle: (_, fresh) => fresh }).catch(() => {});

  /** Says what went wrong and how to send it again. `again` does that for a change with no more to do after it. */
  async function attempt<T>(failure: string, send: () => Promise<T>, then?: (answer: T) => void, again?: () => void) {
    let answer: T;
    try {
      answer = await send();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Something went wrong.";
      toast(`${failure} ${reason}`, {
        tone: "error", action: { label: "Try again", run: again ?? (() => void attempt(failure, send, then)) },
      });
      // The server knows something we don't, such as a change from another window.
      if (!(error instanceof ApiError && error.code === "offline")) reread();
      return;
    }
    then?.(answer);
  }
  const change = <T,>(failure: string, what: Change<T>, then?: (answer: T) => void) => attempt(failure, () => queue.run(what), then);

  function create(input: { kind: NodeKind; section: Section; parentId: string | null; index?: number }, withCursor = false) {
    void change(`The ${input.kind} was not added.`, {
      send: () => api<TreeNode>(`/api/projects/${project.id}/nodes`, { body: { ...input, projectId: project.id, title: "" } }),
      settle: (known, node) => placeNode(known, node, node.position),
    }, (node) => {
      // Not `open`: the chapter list is still naming the new row, on a small screen inside its drawer.
      if (TEXT_KINDS.includes(node.kind)) choose(node.id, withCursor);
    });
  }
  const addChapter = (parentId: string | null, index?: number) => create({ kind: "chapter", section: "body", parentId, index }, true);
  function addChapterBelow() {
    const { parentId, index } = newChapterPlace(tree, activeId);
    addChapter(parentId, index);
  }
  /** A new row got its name with Enter, so now its text is to be written. */
  function onNamed(id: string) {
    const drawer = document.activeElement?.closest("dialog");
    const isOpen = id === activeId && inText && editor && text.current?.documentId === documentId;
    setSheet(null);
    if (!isOpen) {
      choose(id, true);
      wantsCursor.current = true;
      return;
    }
    // A drawer that closes gives the focus back to its button first.
    if (drawer) drawer.addEventListener("close", () => editor.view.focus(), { once: true });
    else editor.view.focus();
  }

  function rename(id: string, name: string) {
    // The queue keeps a title that was refused and knows when a newer one has replaced it.
    void attempt(`The title "${name}" was not saved.`, () => queue.edit(id, { title: name }), undefined, () => queue.getSaveInfo().onRetry?.());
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
      // In the place of the deleted one, so that Back does not lead to it.
      wantsCursor.current = false;
      go({ nodeId: next?.id ?? null, draftId: null, view: view.type === "compare" ? TEXT : view }, true);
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
      if (!openId) return;
      wantsCursor.current = wide;
      go({ nodeId: openId, draftId: null }, true);
    });
  }

  // ---- Panels ----
  function arrange(change: Partial<Layout>) {
    holdLine();
    const next = { ...layout, ...change };
    setLayout(next);
    remember(LAYOUT, JSON.stringify(next));
  }
  const tool = wide ? layout.panel : null;
  // With less room an open panel takes the chapter list's place.
  const chaptersShown = layout.chapters && (roomy || !tool);

  /** A comment is opened from the text, or puts the cursor in its own box, so it does not take the focus to the panel. */
  function openTool(next: Panel, withFocus = true, selected = "") {
    setFocusMode(false);
    if (wide) arrange({ panel: next, lastPanel: next });
    else setSheet(next);
    setArrivals(withFocus ? arrivals + 1 : 0);
    if (next !== "search") return;
    setFind(find + 1);
    // A space at the end, which the search leaves out, makes the same words count again.
    setSelectedText(selected && selected === selectedText ? `${selected} ` : selected);
  }
  /** A drawer that closes because another one opens must not take that one with it. */
  const closeSheet = (isIt: (open: Drawer) => boolean) => setSheet((now) => (now && isIt(now) ? null : now));
  function closeTool() {
    const at = document.activeElement;
    const usedPanel = focusLost() || !!at?.closest("#tools") || at?.id === (tool && toolButtonId(tool));
    arrange({ panel: null });
    // The chapter list, the title or a dialog keeps the focus.
    if (!usedPanel) return;
    if (!inText) viewPage.current?.focus({ preventScroll: true });
    else if (editor) editor.view.focus();
    else page.current?.focus({ preventScroll: true });
  }
  function goToCurrentMatch() {
    if (!editor || !inText) return;
    const { count, index } = editor.storage.searchHighlight;
    if (count > 0) editor.commands.goToMatch(index);
  }
  /** Escape in the Find or Replace field. The other ways to close leave the cursor where the writer put it. */
  function closeSearch() {
    goToCurrentMatch();
    if (wide) closeTool();
    else setSheet(null);
  }
  function toggleTool(next: Tool) {
    if (next === "outline") toggleOutline();
    else if (next === tool) closeTool();
    else openTool(next);
  }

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
  const cards = inText && !focusMode && !sheet;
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
    holdLine();
    setFocusMode(true);
    if (!inText) return showText();
    setSheet(null);
    focusText();
  }
  function leaveFocusMode() {
    holdLine();
    setFocusMode(false);
    if (!document.activeElement?.closest(".manuscript")) focusText();
  }

  const onPreferences = (patch: Partial<Preferences>) => {
    Object.keys(patch).forEach((key) => changedHere.current.add(key));
    return savePreferences(patch).then((saved) => {
      if (!saved) toast("Could not save that change, so it was undone. Try again.", { tone: "error" });
      return saved;
    });
  };

  // ---- Keys ----
  async function saveVersion() {
    title.current?.save();
    if (!documentId || !text.current) return;
    try {
      await text.current.flush({ manual: true });
      await api(`/api/documents/${documentId}/versions`, { body: { name: "Saved by you" } });
      setVersions((n) => n + 1);
      toast("Saved this version");
    } catch (error) {
      toast(`This version was not saved. ${error instanceof Error ? error.message : "Try again."}`, { tone: "error" });
    }
  }
  const run: Record<ShortcutAction, () => void> = {
    focusMode: () => (focusMode ? leaveFocusMode() : enterFocusMode()),
    search: () => {
      const { from, to } = editor?.state.selection ?? { from: 0, to: 0 };
      const inText = document.activeElement?.closest(".manuscript");
      const selected = inText && editor ? editor.state.doc.textBetween(from, to, "\n") : "";
      openTool("search", true, selected.length <= 200 && !selected.includes("\n") ? selected : "");
    },
    newChapter: addChapterBelow,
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
    const toOutline = !action && matches(event, OUTLINE_KEYS);
    if (!action && !toOutline) return;
    // What is in the text's place saves, comments and breaks scenes by itself.
    if (action && !inText && IN_TEXT.includes(action)) {
      if (action !== "saveVersion") return;
      event.preventDefault();
      // Both sides are saved as they are typed. This is for the writer who asks.
      if (view.type === "compare") for (const id of [view.left, view.right]) sessions().view(id).flush({ manual: true }).catch(() => {});
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (action) run[action]();
    else toggleOutline();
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
  const panel = sheet === "chapters" || sheet === "more" ? null : sheet;
  const sheetTitle = panel ? toolLabel(panel) : "More";

  const chapters = (
    <LiveChapters
      onOpenOutline={() => show({ type: "outline" })}
      tree={tree} activeId={activeId} onOpen={open} onCreate={create} onRename={rename} onNamed={onNamed}
      onMove={move} onDuplicate={duplicate} onDelete={remove}
    />
  );
  const tools: ToolProps = {
    project: { ...project, wordCount: bookWords },
    tree, editor: inText ? editor : null, activeId, textNode, documentId, find, versions, onPreferences, sendText,
    onOpenCharacter, onOpenNote, onDrafts, onOpenDraft: openDraft, onCompare: compare,
    entryId: view.type === "entry" ? view.id : null,
    preferences: prefs,
    onTargetWords: (words) => setTarget({ words, of: sentProject }),
    onOpenHit(id) {
      // The panel scrolls to the match. Its list stays, and so does the focus on the hit in it.
      if (id === activeId && isPrimary && inText) return;
      toMatch.current = id !== activeId || !isPrimary;
      choose(id, false);
    },
    onCloseSearch: closeSearch, selectedText,
    async onReplaced(ids) {
      if (textNode && isPrimary && ids.includes(textNode.id)) await text.current?.pull().catch(() => {});
      reread();
    },
    onRestoring, onRestored,
  };
  const saving = { documentId, queue, typing: typingTitle };
  const sprint = (
    <LiveSprint
      projectId={project.id} documentId={documentId} storedProjectWords={bookWords}
      storedWords={isPrimary ? textNode!.wordCount : null} onOpen={() => openTool("goals")}
    />
  );
  const drawerNotice = <Saving {...saving}>{(info) => <DrawerNotice info={info} />}</Saving>;
  const barPlace: BarPlace | null = sheet === "chapters" || sheet === "more" ? sheet
    : sheet === "characters" || sheet === "notes" ? sheet
    : view.type === "outline" ? "outline"
    : view.type === "entry" ? (view.kind === "note" ? "notes" : "characters") : null;
  function goToPlace(to: BarPlace) {
    if (to === "outline") toggleOutline();
    else if (to === "chapters" || to === "more") setSheet(to);
    else openTool(to);
  }
  const sheetWidth = `calc(${Math.round(prefs.fontSize * prefs.pageWidth * 0.56)}px + 2 * clamp(1.25rem, 6vw, 5rem))`;

  return (
    <div ref={desk} className={cx(styles.desk, focusMode && styles.focused, sheetBelow && styles.shared, "relative flex h-dvh flex-col overflow-clip")} onClickCapture={onLink}>
      <a
        href="#page"
        onClick={(event) => {
          event.preventDefault();
          if (inText) focusText();
          else viewPage.current?.focus();
        }}
        className="sr-only rounded-sm bg-raised px-3 py-2 text-sm font-medium shadow-float focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-40"
      >
        Skip to the text
      </a>
      {focusMode ? (
        <FocusBar
          status={<><Saving {...saving}>{(info) => <SaveTrouble info={info} />}</Saving>{sprint}</>}
          onLeave={leaveFocusMode}
        />
      ) : (
        <TopBar
          projectId={project.id} title={project.title}
          status={(
            <>
              <Saving {...saving}>
                {(info) => (
                  <SaveState info={info} documentId={documentId} storedProjectWords={bookWords} storedWords={isPrimary ? textNode!.wordCount : null} />
                )}
              </Saving>
              {sprint}
            </>
          )}
          chaptersShown={wide ? chaptersShown : sheet === "chapters"} tool={tool} outlineShown={view.type === "outline"}
          shortcuts={prefs.shortcuts} reading={reading} onChapters={toggleChapters} onTool={toggleTool} onFocusMode={enterFocusMode}
          onDetails={() => openDetails()} onReadAloud={() => setReading((on) => !on)}
        />
      )}
      <Saving {...saving}>{(info) => <SaveNotice info={info} />}</Saving>
      {inText && textNode && documentId && (
        <DeletedDraft key={documentId} node={textNode} documentId={documentId} onOpen={openDraft} onChapters={reread} />
      )}

      <div role="status">
        {wait !== "none" && (
          <div className="fixed top-12 right-2 z-40 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-x-2 rounded-md border border-line bg-raised py-2 pr-2 pl-4 text-sm shadow-float">
            <p className="py-1 pr-2">
              {wait === "short" ? "Sending your latest text first" : "Your latest text is still on its way. An export would leave it out."}
            </p>
            {wait === "long" && (
              <>
                <Button variant="quiet" size="sm" className="touch:h-11" onClick={() => departure.current?.goAnyway()}>Open anyway</Button>
                <Button variant="quiet" size="sm" className="touch:h-11" onClick={() => departure.current?.cancel()}>Stay here</Button>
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

        <main
          ref={page} id="page" tabIndex={-1} hidden={!inText}
          onScroll={(event) => { if (event.target === page.current && inText) place.current.top = page.current.scrollTop; }}
          className="relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
        >
          <div className="flex min-h-full justify-center">
            {/* What is left of the sheet below the text belongs to the text too. */}
            <div
              className={styles.sheet} style={{ "--sheet": sheetWidth } as CSSProperties}
              onClick={(event) => {
                // Selecting text can end down here as well.
                if (editor && getSelection()?.isCollapsed !== false && (event.target === event.currentTarget || (event.target as Element).matches("nav"))) toEndOfText(editor.view, event.clientY);
              }}
            >
              <h1 className="sr-only">{activeRow ? `${spokenName(activeRow)}, ${project.title}` : project.title}</h1>
              {active && activeRow ? (
                <>
                  {textNode && (
                    <div className={cx(styles.format, "print:hidden", sheetBelow && "max-md:hidden")}>
                      <Toolbar editor={editor} items={prefs.toolbar} projectId={project.id} />
                    </div>
                  )}
                  <div className="mx-auto max-w-[42rem] px-5 pt-[clamp(1.5rem,5vw,4rem)] short:pt-4">
                    <TitleField
                      key={active.id} ref={title} title={active.title} fallback={activeRow.label} onTyping={setTypingTitle}
                      onRename={(name) => rename(active.id, name)} onEnter={() => editor?.commands.focus("start")}
                    />
                    {textNode && documentId && (
                      <div className="mt-1">
                        <DraftSwitcher node={textNode} documentId={documentId} onOpen={openDraft} onCompare={compare} />
                      </div>
                    )}
                  </div>
                  {textNode && documentId ? (
                    <>
                      <DraftGate nodeId={textNode.id} ids={address.draftId ? [address.draftId] : []} onMissing={onDraftMissing}>
                        <ChapterText
                          key={documentId} documentId={documentId} label={spokenName(activeRow)} projectId={project.id} preferences={prefs}
                          editable={restoringId !== documentId} restored={restored}
                          onEditor={onEditor} onText={onText} onWords={onWords}
                        />
                      </DraftGate>
                      <Neighbours activeId={active.id} rows={rows} onOpen={open} />
                    </>
                  ) : (
                    <PartChapters part={activeRow} rows={rows} onOpen={open} onAdd={() => addChapter(active.id)} />
                  )}
                </>
              ) : gone ? (
                <Waiting />
              ) : (
                <EmptyBook onAdd={() => addChapter(null)} />
              )}
            </div>
            {!tool && !focusMode && <div aria-hidden="true" className={styles.table} />}
          </div>
        </main>
        {!inText && (
          <main ref={viewPage} id="view" tabIndex={-1} className="relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-page outline-none">
            <Safe key={view.type}>
              {view.type === "outline" && (
                <>
                  <h1 className="sr-only">{`Outline of ${project.title}`}</h1>
                  <OutlineView project={project} nodes={tree} queue={queue} onOpenText={(id) => open(id)} onClose={() => showText()} />
                </>
              )}
              {view.type === "entry" && (
                <EntryView
                  projectId={project.id} kind={view.kind} id={view.id} nodes={tree}
                  editing={editingId === view.id} onEditing={(on) => setEditingId(on ? view.id : null)}
                  onGo={(id) => {
                    setEditingId(null);
                    show({ ...view, id }, true);
                  }}
                  onClose={() => showText(`entry-row-${view.id}`)} onOpenNode={(id) => open(id)}
                />
              )}
              {view.type === "compare" && (textNode && activeRow ? (
                <>
                  <h1 className="sr-only">{`${spokenName(activeRow)}, ${project.title}`}</h1>
                  <CompareView
                    key={textNode.id} node={textNode} left={view.left} right={view.right} preferences={prefs}
                    onSwap={(left, right) => show({ type: "compare", left, right }, true)}
                    onOpen={openDraft} onClose={() => showText()} onChange={onDrafts}
                  />
                </>
              ) : gone ? <Waiting /> : (
                <div className="flex flex-col items-center gap-4 px-5 py-12">
                  <p className="text-ink-soft">There are no drafts to compare here.</p>
                  <Button variant="quiet" onClick={() => showText()}>Back to the text</Button>
                </div>
              ))}
            </Safe>
          </main>
        )}

        {tool && (
          <aside id="tools" aria-labelledby="tool-title" hidden={focusMode} className="w-80 shrink-0 bg-rail">
            <div data-fades className="h-full">
              <ToolPanel tool={tool} arrivals={arrivals} onClose={closeTool} {...tools} />
            </div>
          </aside>
        )}
      </div>

      {editor && inText && (
        <CheckCard editor={editor} preferences={prefs} onPreferences={onPreferences} onAllChecks={() => openTool("checks")} />
      )}

      {editor && inText && reading && <ReadAloudBar editor={editor} onClose={() => setReading(false)} />}
      {!wide && !focusMode && !sheetBelow && <BottomBar current={barPlace} onGo={goToPlace} />}
      {!wide && (
        <>
          <Sheet open={sheet === "chapters"} onClose={() => closeSheet((open) => open === "chapters")} side="left" title={project.title} padded={false}>
            {sheet === "chapters" && <>{drawerNotice}{chapters}</>}
          </Sheet>
          <Sheet open={sheet === "more"} onClose={() => closeSheet((open) => open === "more")} side="right" title="More">
            {sheet === "more" && <>{drawerNotice}<MoreTools
              onTool={toggleTool} onFocusMode={enterFocusMode} onDetails={() => { setSheet(null); openDetails(); }}
              onReadAloud={() => { setSheet(null); setReading(true); }}
            /></>}
          </Sheet>
          <Sheet
            open={panel !== null && !sheetBelow} side="right"
            onClose={() => closeSheet((open) => open !== "chapters" && open !== "more" && !BELOW_TEXT.includes(open))}
            title={sheetTitle} padded={!!panel && needsPadding(panel)}
          >
            {panel && !sheetBelow && <>{drawerNotice}<ToolContent tool={panel} {...tools} /></>}
          </Sheet>
          {/* Search puts the cursor in its own field. */}
          <Sheet open={sheetBelow} onClose={() => closeSheet((open) => BELOW_TEXT.includes(open))} side="bottom" focusOnOpen={panel !== "search"} title={sheetTitle}>
            {panel && sheetBelow && <ToolContent tool={panel} {...tools} />}
          </Sheet>
        </>
      )}
    </div>
  );
}
