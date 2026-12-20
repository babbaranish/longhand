"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  useLayoutEffect, useRef, useState, useTransition, type CSSProperties, type KeyboardEvent, type MouseEvent,
} from "react";
import { isDoublePress, spineThickness, stepBook, targetGap, type Box, type Press } from "@/lib/spine";
import type { Project } from "@/lib/types";
import { Book } from "./Book";
import { BookDetails } from "./BookDetails";
import type { BookChange } from "./library-query";
import styles from "./shelf.module.css";

function boxesOf(list: HTMLElement) {
  return Array.from(list.children as HTMLCollectionOf<HTMLElement>, (li) => ({
    left: li.offsetLeft, top: li.offsetTop, width: li.offsetWidth,
  }));
}

/** The books as spines. Pressing one pulls it out and shows its details. */
export function Shelf({
  books,
  all,
  changing,
  onChange,
}: {
  books: Project[];
  /** Every book of the group, not only the ones found, so the shelf keeps its size while the writer searches. */
  all: Project[];
  changing: boolean;
  /** Says whether the change was made. */
  onChange: (project: Project, change: BookChange) => Promise<boolean>;
}) {
  const router = useRouter();
  const openId = useSearchParams().get("book");
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<Map<Element, Box> | null>(null);
  const lastPress = useRef<(Press & { id: string }) | null>(null);
  const skipClick = useRef(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [opening, startOpening] = useTransition();

  const opened = books.findIndex((p) => p.id === openId);
  const focused = books.findIndex((p) => p.id === focusedId);
  const tabStop = opened >= 0 ? opened : Math.max(0, focused);
  const row = all.reduce((sum, p) => sum + spineThickness(p.wordCount) + targetGap(p.wordCount, p.targetWords), 0);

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

  function focusBook(id: string) {
    document.getElementById(`book-${id}`)?.focus();
  }

  function openBook(id: string) {
    if (books.find((p) => p.id === id)?.deletedAt) return;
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
    const { id } = books[next];
    // With a book out, the arrows pull out the next one, like leafing along the shelf.
    if (opened >= 0) pull(id);
    focusBook(id);
  }

  return (
    <div
      className={`${styles.case} mt-6 flex-1 md:mt-0`}
      style={{ "--row": Math.max(1, row), "--count": all.length } as CSSProperties}
    >
      <p id="shelf-keys" hidden>
        Press Enter for details. Arrow keys move between books.
      </p>
      <p id="open-book-keys" hidden>
        {books[opened]?.deletedAt
          ? "Details are shown. Restore the book to open it."
          : "Details are shown. Press Enter to open the book, or Escape to hide the details."}
      </p>
      <p role="status" className="sr-only">
        {opened >= 0 && "Details shown."}
      </p>
      <div className={styles.gutter}>
        <ul
          ref={list}
          className={styles.books}
          aria-label="Books"
          onPointerDownCapture={(event) => onSecondPress({ x: event.clientX, y: event.clientY, at: event.timeStamp })}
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
            focusBook(books[opened].id);
          }}
        >
          {books.map((project, i) => (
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
                  opening={opening}
                  changing={changing}
                  onOpenBook={() => openBook(project.id)}
                  onChange={async (change) => {
                    if (await onChange(project, change)) pull(null);
                  }}
                  onClose={() => {
                    pull(null);
                    focusBook(project.id);
                  }}
                />
              )}
            </Book>
          ))}
        </ul>
      </div>
    </div>
  );
}
