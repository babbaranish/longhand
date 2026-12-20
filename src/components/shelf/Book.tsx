"use client";

import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import type { Project } from "@/lib/types";
import { lettering, spineHeight, spineThickness, standsUpright, targetGap } from "@/lib/spine";
import { progressOfTarget, TYPE_LABELS } from "./format";
import styles from "./shelf.module.css";

/** One book on the shelf. Its children are the details, shown while it is pulled out. */
export function Book({
  project,
  open,
  tabbable,
  onToggle,
  onOpenBook,
  onFocus,
  onKeyDown,
  children,
}: {
  project: Project;
  open: boolean;
  tabbable: boolean;
  onToggle: (event: MouseEvent) => void;
  onOpenBook: () => void;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  children?: ReactNode;
}) {
  const { id, title, type, cloth, wordCount, targetWords } = project;
  const thick = spineThickness(wordCount);
  const tall = spineHeight(type);
  const gap = targetGap(wordCount, targetWords);
  const { size, lines, text } = lettering(title, thick, tall);
  const vars = {
    "--thick": thick,
    "--tall": tall,
    "--gap": gap,
    "--size": size,
    "--lines": lines,
    "--cloth": `var(--cloth-${cloth})`,
    "--cloth-ink": `var(--cloth-${cloth}-ink)`,
  } as CSSProperties;

  return (
    <li className={`${styles.book} ${styles.cloth}`} style={vars} data-open={open || undefined}>
      <button
        type="button"
        id={`book-${id}`}
        className={styles.spine}
        data-type={type}
        title={title}
        aria-label={`${title}. ${TYPE_LABELS[type]}, ${progressOfTarget(wordCount, targetWords)}`}
        // Not aria-expanded: that promises a second press hides the details, and it opens the book.
        aria-current={open || undefined}
        aria-describedby={open ? "open-book-keys" : "shelf-keys"}
        tabIndex={tabbable ? 0 : -1}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          // detail is 0 for a key press. Shelf.tsx handles double clicks.
          if (open && event.detail === 0) onOpenBook();
          else onToggle(event);
        }}
      >
        <span className={styles.joint} />
        <span className={styles.head} />
        <span className={styles.foot} />
        <span className={styles.title} data-wrap={lines > 1 || undefined} data-upright={standsUpright(title) || undefined}>
          {text}
        </span>
      </button>
      {gap > 0 && <span className={styles.gap} title={progressOfTarget(wordCount, targetWords)} />}
      {children}
    </li>
  );
}
