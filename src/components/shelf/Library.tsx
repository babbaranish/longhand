"use client";

import { LayoutGrid, LibraryBig, Plus, Search, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition,
  type ComponentType, type CSSProperties, type MouseEvent,
} from "react";
import { newest, onDetailsSaved } from "@/components/details/details-saved";
import { Button, IconButton, Input, Select, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { CLOTHS, type Project } from "@/lib/types";
import { BookCard } from "./BookCard";
import { counted, GROUP_LABELS, number, statusLabel, type BookGroup } from "./format";
import { findBooks, genresOf, inGroup, libraryUrl, readQuery, SORTS, undoOf, type BookChange, type LibraryQuery, type Sort } from "./library-query";
import { readLayout, saveLayout, watchLayout } from "./layout-choice";
import { NewBookDialog } from "./NewBookDialog";
import { Shelf } from "./Shelf";
import { StatusDialog } from "./StatusDialog";
import styles from "./shelf.module.css";

type Importer = ComponentType<{ open: boolean; onClose: () => void; onDone: (projectIds: string[], summary?: string) => void }>;

const NOTES = {
  archived: {
    some: "Archived books keep all their text. Unarchive one to put it back with the others.",
    none: "No archived books. Archive a book to put it away without deleting it.",
  },
  deleted: {
    some: "Deleted books keep all their text. Restore one to bring it back.",
    none: "No deleted books. If you delete one, it is kept here and you can restore it.",
  },
};

const GROUPS = Object.entries(GROUP_LABELS) as [BookGroup, string][];

function said(name: string, change: BookChange) {
  if ("status" in change) return `Status of "${name}" is now ${statusLabel(change.status)}.`;
  if ("archived" in change) return `${change.archived ? "Archived" : "Unarchived"} "${name}".`;
  return `${change.deleted ? "Deleted" : "Restored"} "${name}".`;
}

const MINUTE = 60_000;
const everyMinute = (onChange: () => void) => {
  const timer = setInterval(onChange, MINUTE);
  return () => clearInterval(timer);
};

/** The query lives here while the writer types, and in the address a moment later. */
function useLibraryQuery() {
  const params = useSearchParams();
  const [query, setQuery] = useState(() => readQuery(params));
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const onBack = () => {
      if (window.location.pathname === "/") setQuery(readQuery(new URLSearchParams(window.location.search)));
    };
    window.addEventListener("popstate", onBack);
    return () => {
      window.removeEventListener("popstate", onBack);
      clearTimeout(waiting.current);
    };
  }, []);

  function write(next: LibraryQuery) {
    clearTimeout(waiting.current);
    const url = libraryUrl(next, window.location.search);
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }

  function change(patch: Partial<LibraryQuery>) {
    const next = { ...query, ...patch };
    setQuery(next);
    // Another group is like another page, so Back returns from it.
    if (next.view !== query.view) {
      write(query);
      window.history.pushState(null, "", libraryUrl(next, window.location.search));
    } else if (next.q !== query.q) {
      // Browsers refuse an address that changes with every key.
      clearTimeout(waiting.current);
      waiting.current = setTimeout(() => write(next), 300);
    } else write(next);
  }

  return { query, change, settle: () => write(query) };
}

export function Library({ projects, progress }: { projects: Project[]; progress: string }) {
  const router = useRouter();
  const toast = useToast();
  const { query, change: setQuery, settle } = useLibraryQuery();
  const { view } = query;
  const layout = useSyncExternalStore(watchLayout, readLayout, () => "covers" as const);
  const now = useSyncExternalStore(everyMinute, () => Math.floor(Date.now() / MINUTE) * MINUTE, () => null);
  const groups = useRef<HTMLElement>(null);
  const [dialog, setDialog] = useState({ open: false, count: 0 });
  const [statusOf, setStatusOf] = useState<{ project: Project | null; open: boolean }>({ project: null, open: false });
  const [importer, setImporter] = useState<{ Dialog: Importer | null; open: boolean }>({ Dialog: null, open: false });
  const [loadingImport, setLoadingImport] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  const books = useMemo(() => projects.map(newest), [projects]);
  // Only of the books in this group: a genre that only deleted books have would find nothing.
  const genres = useMemo(() => genresOf(books.filter((p) => inGroup(p, view))), [books, view]);
  // A genre that no book has any more would hide everything without saying why.
  const genre = genres.find((g) => g.toLowerCase() === query.genre.trim().toLowerCase()) ?? "";
  // Typing stays quick: the books follow when there is time.
  const { q, sort } = useDeferredValue(query);
  const visible = useMemo(() => findBooks(books, { view, q, genre, sort }), [books, view, q, genre, sort]);
  const group = books.filter((p) => inGroup(p, view));
  const filtered = q.trim() !== "" || genre !== "";
  const noBooks = view === "all" && group.length === 0;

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

  // Browser Back shows the page as it was, so every visit asks for the books again. So do details that were still
  // being saved when the writer left them, words written in another tab, and a new day.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && router.refresh();
    refresh();
    document.addEventListener("visibilitychange", refresh);
    const stop = onDetailsSaved(refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      stop();
    };
  }, [router]);

  // On a narrow screen the groups scroll sideways, and the chosen one may be out of sight.
  useEffect(() => {
    const chosen = groups.current?.querySelector<HTMLElement>("[aria-current]");
    if (chosen && groups.current) groups.current.scrollLeft = chosen.offsetLeft - 48;
  }, [view]);

  const change = useCallback(
    async (project: Project, patch: BookChange): Promise<boolean> => {
      const send = (body: BookChange) => api<Project>(`/api/projects/${project.id}`, { method: "PATCH", body });
      const name = project.title.length > 60 ? `${project.title.slice(0, 57).trimEnd()}...` : project.title;
      const focusOn = (id: string | undefined) => document.getElementById(id ?? "new-book")?.focus();
      const undo = async () => {
        try {
          await send(undoOf(project, patch));
          startRefresh(() => router.refresh());
        } catch (error) {
          toast(`"${name}" was not changed back. ${(error as Error).message}`, { tone: "error" });
        }
      };
      setSending(true);
      try {
        await send(patch);
        // The book is about to leave this group, so focus goes to the one beside it.
        if (!("status" in patch) || view !== "all") {
          const item = document.getElementById(`book-${project.id}`)?.closest("li");
          focusOn((item?.nextElementSibling ?? item?.previousElementSibling)?.querySelector('[id^="book-"]')?.id);
        }
        startRefresh(() => router.refresh());
        toast(said(name, patch), { action: { label: "Undo", run: undo } });
        return true;
      } catch (error) {
        focusOn(`book-${project.id}`);
        toast(`"${name}" was not changed. ${(error as Error).message}`, { tone: "error" });
        return false;
      } finally {
        setSending(false);
      }
    },
    [router, toast, view],
  );

  const askStatus = useCallback((project: Project) => setStatusOf({ project, open: true }), []);
  const startBook = () => setDialog(({ count }) => ({ open: true, count: count + 1 }));

  async function onImport() {
    setLoadingImport(true);
    try {
      const { ImportDialog } = await import("@/components/backup/ImportDialog");
      setImporter({ Dialog: ImportDialog, open: true });
    } catch {
      toast("Could not open the import. Check that Longhand is running, then try again.", { tone: "error" });
    } finally {
      setLoadingImport(false);
    }
  }

  function onImported(ids: string[], summary?: string) {
    setImporter((i) => ({ ...i, open: false }));
    startRefresh(() => router.refresh());
    const open = { label: "Open", run: () => router.push(`/projects/${ids[0]}`) };
    if (summary) toast(summary, ids.length === 1 ? { action: open } : undefined);
  }

  function chooseGroup(event: MouseEvent, next: BookGroup) {
    // A real link, so it can also open in a new tab. Every book is here already, so nothing needs loading.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setQuery({ view: next });
  }

  return (
    <main className="flex min-h-dvh flex-col">
      <header className={`${styles.gutter} pt-5 md:pt-7`}>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-3">
          <h1 className="mr-auto font-semibold">Longhand</h1>
          <Link
            href="/settings"
            className="inline-flex h-9 items-center gap-2 rounded-sm px-3 text-sm font-medium transition-[background-color] duration-150 ease-out hover:bg-ink/8 touch:h-11"
          >
            <Settings size={18} strokeWidth={1.75} aria-hidden="true" />
            Settings
          </Link>
          <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1">
            <Button variant="outline" busy={loadingImport} onClick={onImport}>Import or restore</Button>
            <Button id="new-book" onClick={startBook}>
              <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
              New book
            </Button>
          </div>
        </div>
        <p className="mt-6 max-w-[60ch] text-xl leading-snug text-pretty tabular-nums md:mt-8">
          {books.length === 0
            ? "Your library is ready. Start a new book, import one you have already begun, or restore a backup."
            : view === "archived" || view === "deleted"
              ? NOTES[view][group.length ? "some" : "none"]
              : progress}
        </p>
        {books.length > 0 && (
          <>
            <nav ref={groups} aria-label="Book groups" className="relative -mx-2 mt-4 overflow-x-auto [scrollbar-width:none]">
              <ul className="flex">
                {GROUPS.map(([id, label]) => (
                  <li key={id}>
                    <Link
                      href={libraryUrl({ ...query, view: id })}
                      prefetch={false}
                      onClick={(event) => chooseGroup(event, id)}
                      aria-current={id === view ? "page" : undefined}
                      className="inline-flex h-9 items-center rounded-sm px-2 text-sm whitespace-nowrap text-ink-soft underline-offset-[0.4em] -outline-offset-2! hover:text-ink aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-green aria-[current]:decoration-2 touch:h-11"
                    >
                      <span className="tabular-nums">{label} {number(books.filter((p) => inGroup(p, id)).length)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="relative block min-w-0 max-md:flex-1 md:w-72">
                <Search
                  size={18}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft"
                />
                <Input
                  type="search"
                  aria-label="Search title, subtitle, description, genre and synopsis"
                  placeholder="Search books"
                  maxLength={200}
                  value={query.q}
                  onChange={(e) => setQuery({ q: e.target.value })}
                  onBlur={settle}
                  className="pl-9.5"
                />
              </span>
              <div role="group" aria-label="Show books as" className="flex gap-1">
                <IconButton label="Covers" active={layout === "covers"} onClick={() => saveLayout("covers")}>
                  <LayoutGrid size={18} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
                <IconButton label="Shelf" active={layout === "shelf"} onClick={() => saveLayout("shelf")}>
                  <LibraryBig size={18} strokeWidth={1.75} aria-hidden="true" />
                </IconButton>
              </div>
              <div className="flex gap-2 max-md:w-full max-md:*:min-w-0 max-md:*:flex-1 md:ml-auto">
                {genres.length > 0 && (
                  <Select aria-label="Genre" className="md:max-w-48" value={genre} onChange={(e) => setQuery({ genre: e.target.value })}>
                    <option value="">Any genre</option>
                    {genres.map((g) => <option key={g} value={g}>{g}</option>)}
                  </Select>
                )}
                <Select aria-label="Sort by" value={query.sort} onChange={(e) => setQuery({ sort: e.target.value as Sort })}>
                  {Object.entries(SORTS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </div>
            </div>
          </>
        )}
      </header>

      <p role="status" className="sr-only">
        {filtered && `${counted(visible.length, "book")} found.`}
      </p>

      <div className="flex flex-1 flex-col" aria-busy={refreshing}>
        {noBooks ? (
          // As wide as one novel, for the sizes that Shelf works out from its books.
          <div className={`${styles.case} mt-6 flex-1 md:mt-0`} style={{ "--row": 34, "--count": 1 } as CSSProperties}>
            <div className={styles.gutter}>
              <div className={styles.books}>
                <div className={`${styles.book} ${styles.firstSlot}`}>
                  <button type="button" className={styles.first} onClick={startBook}>
                    <span className={styles.firstSpine} />
                    <span className={styles.firstCover}>
                      <span className={styles.firstTitle}>{books.length ? "Start a new book" : "Start your first book"}</span>
                      <span className="text-sm text-ink-soft">Give it a title and choose its cloth</span>
                    </span>
                  </button>
                </div>
              </div>
              <div className="grid justify-items-center gap-3 py-6 text-center">
                <p className="text-sm text-ink-soft">Did you save a backup, here or on another computer?</p>
                <Button variant="outline" busy={loadingImport} onClick={onImport}>Restore a backup</Button>
              </div>
            </div>
          </div>
        ) : visible.length === 0 ? (
          (filtered || (view !== "archived" && view !== "deleted")) && (
            <p className={`${styles.gutter} py-10`}>
              {filtered
                ? "No book matches this search."
                : `No books in ${GROUP_LABELS[view].toLowerCase()}. You can change the status of a book in its details.`}{" "}
              <button
                type="button"
                className="font-medium text-green underline touch:min-h-11"
                onClick={() => setQuery({ q: "", genre: "", ...(!filtered && { view: "all" }) })}
              >
                {filtered ? "Clear the search" : "Show all books"}
              </button>
            </p>
          )
        ) : layout === "shelf" ? (
          <Shelf books={visible} all={group} changing={sending || refreshing} onChange={change} />
        ) : (
          <div className={`${styles.gutter} pt-4 pb-16`}>
            <ul className={styles.covers} aria-label="Books">
              {visible.map((project) => (
                <BookCard key={project.id} project={project} now={now} onChange={change} onStatus={askStatus} />
              ))}
            </ul>
          </div>
        )}
      </div>

      <NewBookDialog
        key={dialog.count}
        open={dialog.open}
        onClose={() => setDialog((d) => ({ ...d, open: false }))}
        firstCloth={CLOTHS[books.length % CLOTHS.length]}
      />
      {statusOf.project && (
        <StatusDialog
          project={statusOf.project}
          open={statusOf.open}
          onClose={() => setStatusOf((s) => ({ ...s, open: false }))}
          onChoose={(status) => statusOf.project && void change(statusOf.project, { status })}
        />
      )}
      {importer.Dialog && (
        <importer.Dialog
          open={importer.open}
          onClose={() => setImporter((i) => ({ ...i, open: false }))}
          onDone={onImported}
        />
      )}
    </main>
  );
}
