"use client";

import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";
import styles from "@/components/shelf/shelf.module.css";
import { spineHeight, spineThickness } from "@/lib/spine";
import type { ProjectType } from "@/lib/types";

const SHAPES: [ProjectType, number][] = [
  ["novel", 60_000], ["novella", 25_000], ["novel", 8_000], ["poetry", 12_000], ["novel", 90_000],
];
const ROW = SHAPES.reduce((sum, [, words]) => sum + spineThickness(words), 0);

export default function Loading() {
  // This also stands in for settings and the pages of a book, which look nothing like a shelf.
  const onShelf = usePathname() === "/";
  if (!onShelf) return <p role="status" className="p-5 text-ink-soft md:p-7">Loading</p>;

  return (
    <main className="flex min-h-dvh flex-col">
      <header className={`${styles.gutter} h-64 pt-5 md:h-45 md:pt-7`}>
        <p className="flex h-11 items-center font-semibold md:h-9">Longhand</p>
        <p role="status" className="mt-6 text-xl leading-snug text-ink-soft md:mt-8">Fetching your books</p>
      </header>
      <div
        className={`${styles.case} mt-6 flex-1 md:mt-0`}
        style={{ "--row": ROW, "--count": SHAPES.length } as CSSProperties}
        aria-hidden="true"
      >
        <div className={styles.gutter}>
          <div className={styles.books}>
            {SHAPES.map(([type, words], i) => (
              <div
                key={i}
                className={styles.book}
                style={{ "--thick": spineThickness(words), "--tall": spineHeight(type) } as CSSProperties}
              >
                <span className={`${styles.spine} ${styles.ghost}`} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
