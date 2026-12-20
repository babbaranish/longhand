"use client";

import { Plus, Search, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect, useLayoutEffect, useRef, useState, useTransition, type CSSProperties, type KeyboardEvent, type MouseEvent,
} from "react";
import { Button, Input, Select, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { isDoublePress, spineThickness, stepBook, targetGap, type Box, type Press } from "@/lib/spine";
import { CLOTHS, PROJECT_STATUSES, type Project, type ProjectStatus } from "@/lib/types";
import { Book } from "./Book";
import { BookDetails, type BookChange, type ShelfView } from "./BookDetails";
import { NewBookDialog } from "./NewBookDialog";
import { STATUS_LABELS } from "./format";
import styles from "./shelf.module.css";

const SORTS = {
  opened: { label: "Last opened", compare: (a: Project, b: Project) => openedAt(b).localeCompare(openedAt(a)) },
  title: { label: "Title", compare: (a: Project, b: Project) => a.title.localeCompare(b.title, "en", { numeric: true }) },
  words: { label: "Most words", compare: (a: Project, b: Project) => b.wordCount - a.wordCount },
  created: { label: "Newest", compare: (a: Project, b: Project) => b.createdAt.localeCompare(a.createdAt) },
};
type Sort = keyof typeof SORTS;

function openedAt(project: Project) {
  return project.lastOpenedAt ?? project.createdAt;
}

const VIEWS: { view: ShelfView; label: string; href: string }[] = [
  { view: "active", label: "On the shelf", href: "/" },
  { view: "archived", label: "Archived", href: "/?view=archived" },
  { view: "deleted", label: "Deleted", href: "/?view=deleted" },
];

const NOTES: Record<Exclude<ShelfView, "active">, { some: string; none: string }> = {
  archived: {
    some: "Archived books keep all their text. Unarchive one to put it back on the shelf.",
    none: "No archived books. Archive a book to take it off the shelf without deleting it.",
  },
  deleted: {
    some: "Deleted books are kept until they are removed by hand. Longhand never erases them on its own.",
    none: "No deleted books. If you delete one, it is kept here and you can restore it.",
  },
};

const DONE = (change: BookChange) =>
  "archived" in change ? (change.archived ? "Archived" : "Unarchived") : change.deleted ? "Deleted" : "Restored";

function boxesOf(list: HTMLElement) {
  return Array.from(list.children as HTMLCollectionOf<HTMLElement>, (li) => ({
    left: li.offsetLeft, top: li.offsetTop, width: li.offsetWidth,
  }));
}

export function Shelf({ projects, view, progress }: { projects: Project[]; view: ShelfView; progress: string }) {
  const router = useRouter();
  const toast = useToast();
  const openId = useSearchParams().get("book");
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<Map<Element, Box> | null>(null);
  const lastPress = useRef<(Press & { id: string }) | null>(null);
  const skipClick = useRef(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ProjectStatus | "">("");
  const [sort, setSort] = useState<Sort>("opened");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState({ open: false, count: 0 });
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [opening, startOpening] = useTransition();

  const needle = query.trim().toLowerCase();
  const visible = projects
    .filter((p) => !status || p.status === status)
    .filter((p) => !needle || [p.title, p.genre, p.synopsis].some((text) => text.toLowerCase().includes(needle)))
    .sort(SORTS[sort].compare);
  const opened = visible.findIndex((p) => p.id === openId);
  const focused = visible.findIndex((p) => p.id === focusedId);
  const tabStop = opened >= 0 ? opened : Math.max(0, focused);
  // Every book counts, not only the ones found, so the shelf keeps its size while the writer searches.
  const row = projects.reduce((sum, p) => sum + spineThickness(p.wordCount) + targetGap(p.wordCount, p.targetWords), 0);

  // The stylesheet makes room for the open book. This slides each book from where it stood before.
  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    document.getElementById(`book-${openId}`)?.closest("li")?.scrollIntoView({ block: "nearest" });
    if (!from || !list.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const li of list.current.querySelectorAll<HTMLElement>(":scope > li")) {
      const old = from.get(li);
      if (!old || (old.left === li.offsetLeft && old.top === li.offsetTop)) continue;
      li.animate(
        [{ transform: `translate(${old.left - li.offsetLeft}px, ${old.top - li.offsetTop}px)` }, { transform: "none" }],
        { duration: 380, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      );
    }
  }, [openId]);

  // Text a crash left in this browser is sent even if its book is never opened. Loaded late to keep Yjs out of
  // the shelf. A failure stays quiet: the text is still here, and goes out when its chapter is opened.
  // A chapter just left is still being saved when the server counts its words, so every save that lands refreshes them.
  useEffect(() => {
    let gone = false;
    let stop = () => {};
    import("@/lib/manuscript/local")
      .then((local) => {
        if (gone) return;
        stop = local.onTextSaved(() => router.refresh());
        return local.syncLeftovers();
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop();
    };
  }, [router]);

  // Words written in another tab, and a new day, show up when the writer comes back here.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [router]);

  function pull(id: string | null) {
    if (list.current) {
      const boxes = boxesOf(list.current);
      before.current = new Map(Array.from(list.current.children, (li, i) => [li, boxes[i]]));
    }
    const params = new URLSearchParams(window.location.search);
    if (id) params.set("book", id);
    else params.delete("book");
    window.history.replaceState(null, "", params.size ? `?${params}` : window.location.pathname);
  }

  function focusBook(id: string | undefined) {
    document.getElementById(id ? `book-${id}` : "new-book")?.focus();
  }

  function openBook(id: string) {
    if (view === "deleted") return;
    startOpening(() => router.push(`/projects/${id}`));
  }

  function press(event: MouseEvent, id: string) {
    lastPress.current = { id, x: event.clientX, y: event.clientY, at: event.timeStamp };
    pull(id === openId ? null : id);
  }

  // The first click can move the book away, so a double click is told by where and when, not by target.
  function onSecondPress(event: Press) {
    const first = lastPress.current;
    lastPress.current = null;
    skipClick.current = first !== null && isDoublePress(first, event);
    if (first && skipClick.current) openBook(first.id);
  }

  function onKeyDown(event: KeyboardEvent, index: number) {
    if (event.metaKey || event.ctrlKey || event.altKey || !list.current) return;
    const next = stepBook(boxesOf(list.current), index, event.key);
    if (next === null) return;
    event.preventDefault();
    const { id } = visible[next];
    // With a book out, the arrows pull out the next one, like leafing along the shelf.
    if (opened >= 0) pull(id);
    focusBook(id);
  }

  async function change(project: Project, patch: BookChange) {
    const send = (body: BookChange) => api<Project>(`/api/projects/${project.id}`, { method: "PATCH", body });
    const name = project.title.length > 60 ? `${project.title.slice(0, 57).trimEnd()}...` : project.title;
    const index = visible.indexOf(project);
    const neighbour = visible[index + 1] ?? visible[index - 1];
    const undo = async () => {
      try {
        await send("archived" in patch ? { archived: !patch.archived } : { deleted: !patch.deleted });
        startRefresh(() => router.refresh());
      } catch (error) {
        toast(`"${name}" was not changed back. ${(error as Error).message}`, { tone: "error" });
      }
    };
    setSending(true);
    try {
      await send(patch);
      pull(null);
      focusBook(neighbour?.id);
      startRefresh(() => router.refresh());
      toast(`${DONE(patch)} "${name}".`, { action: { label: "Undo", run: undo } });
    } catch (error) {
      focusBook(project.id);
      toast(`"${name}" was not changed. ${(error as Error).message}`, { tone: "error" });
    } finally {
      setSending(false);
    }
  }

  const startBook = () => setDialog(({ count }) => ({ open: true, count: count + 1 }));
  const firstRun = view === "active" && projects.length === 0;

  return (
    <main className="flex min-h-dvh flex-col">
      <header className={`${styles.gutter} pt-5 md:pt-7`}>
        <div className="flex items-center justify-between gap-4">
          <h1 className="font-semibold">Longhand</h1>
          <div className="flex items-center gap-1">
            <Link
              href="/settings"
              className="inline-flex h-9 items-center gap-2 rounded-sm px-3 text-sm font-medium transition-[background-color] duration-150 ease-out hover:bg-ink/8 max-md:h-11"
            >
              <Settings size={18} strokeWidth={1.75} aria-hidden="true" />
              Settings
            </Link>
            <Button id="new-book" onClick={startBook}>
              <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
              New book
            </Button>
          </div>
        </div>
        <p className="mt-6 max-w-[60ch] text-xl leading-snug text-pretty tabular-nums md:mt-8">
          {firstRun
            ? "Your shelf is ready. A book starts thin and gets thicker with every page you write."
            : view === "active"
              ? progress
              : NOTES[view][projects.length ? "some" : "none"]}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
          {projects.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 max-md:w-full">
              <span className="relative block w-72 max-md:w-full">
                <Search
                  size={18}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft"
                />
                <Input
                  type="search"
                  aria-label="Search by title, genre or synopsis"
                  placeholder="Title, genre or synopsis"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9.5"
                />
              </span>
              <div className="flex gap-2 max-md:w-full max-md:*:flex-1">
                <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus | "")}>
                  <option value="">Any status</option>
                  {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                </Select>
                <Select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {Object.entries(SORTS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </div>
            </div>
          )}
          <nav aria-label="Shelves" className="-mx-2 flex md:ml-auto">
            {VIEWS.map((v) => (
              <Link
                key={v.view}
                href={v.href}
                aria-current={v.view === view ? "page" : undefined}
                className="inline-flex h-9 items-center rounded-sm px-2 text-sm text-ink-soft underline-offset-[0.4em] hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-green aria-[current]:decoration-2 max-md:h-11"
              >
                {v.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <p id="shelf-keys" hidden>
        Press Enter for details. Arrow keys move between books.
      </p>
      <p id="open-book-keys" hidden>
        {view === "deleted"
          ? "Details are shown. Restore the book to open it."
          : "Details are shown. Press Enter to open the book, or Escape to hide the details."}
      </p>
      <p role="status" className="sr-only">
        {needle || status ? `${visible.length} ${visible.length === 1 ? "book" : "books"} found. ` : ""}
        {opened >= 0 && "Details shown."}
      </p>

      <div
        className={`${styles.case} mt-6 flex-1 md:mt-0`}
        style={{ "--row": Math.max(1, row), "--count": projects.length } as CSSProperties}
        aria-busy={refreshing}
      >
        <div className={styles.gutter}>
          {visible.length > 0 ? (
            <ul
              ref={list}
              className={styles.books}
              aria-label="Books"
              onPointerDownCapture={(event) =>
                onSecondPress({ x: event.clientX, y: event.clientY, at: event.timeStamp })
              }
              onClickCapture={(event) => {
                // The second click may land on whatever moved under the pointer. It must not act on that.
                if (!skipClick.current || event.detail === 0) return;
                skipClick.current = false;
                event.preventDefault();
                event.stopPropagation();
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || opened < 0) return;
                pull(null);
                focusBook(visible[opened].id);
              }}
            >
              {visible.map((project, i) => (
                <Book
                  key={project.id}
                  project={project}
                  open={i === opened}
                  tabbable={i === tabStop}
                  onToggle={(event) => press(event, project.id)}
                  onOpenBook={() => openBook(project.id)}
                  onFocus={() => setFocusedId(project.id)}
                  onKeyDown={(event) => onKeyDown(event, i)}
                >
                  {i === opened && (
                    <BookDetails
                      project={project}
                      view={view}
                      opening={opening}
                      changing={sending || refreshing}
                      onOpenBook={() => openBook(project.id)}
                      onChange={(patch) => change(project, patch)}
                      onClose={() => {
                        pull(null);
                        focusBook(project.id);
                      }}
                    />
                  )}
                </Book>
              ))}
            </ul>
          ) : firstRun ? (
            <div className={styles.books}>
              <div className={`${styles.book} ${styles.firstSlot}`}>
                <button type="button" className={styles.first} onClick={startBook}>
                  <span className={styles.firstSpine} />
                  <span className={styles.firstCover}>
                    <span className={styles.firstTitle}>Start your first book</span>
                    <span className="text-sm text-ink-soft">Give it a title and choose its cloth</span>
                  </span>
                </button>
              </div>
            </div>
          ) : projects.length > 0 ? (
            <p className="py-10">
              No book matches this search and status.{" "}
              <button
                type="button"
                className="font-medium text-green underline max-md:min-h-11"
                onClick={() => {
                  setQuery("");
                  setStatus("");
                }}
              >
                Show all books
              </button>
            </p>
          ) : null}
        </div>
      </div>

      <NewBookDialog
        key={dialog.count}
        open={dialog.open}
        onClose={() => setDialog((d) => ({ ...d, open: false }))}
        firstCloth={CLOTHS[projects.length % CLOTHS.length]}
      />
    </main>
  );
}
