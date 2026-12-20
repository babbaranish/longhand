"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { readLayout, watchLayout } from "@/components/shelf/layout-choice";
import styles from "@/components/shelf/shelf.module.css";

const control = `${styles.ghost} h-9 rounded-sm touch:h-11`;

export default function Loading() {
  const layout = useSyncExternalStore(watchLayout, readLayout, () => "covers" as const);
  // This also stands in for settings and the pages of a book, which look nothing like the library.
  const inLibrary = usePathname() === "/";
  if (!inLibrary) return <p role="status" className="p-5 text-ink-soft md:p-7">Loading</p>;

  // The same rows with the same heights as Library.tsx, so nothing moves when the books arrive.
  return (
    <main className="flex min-h-dvh flex-col">
      <header className={`${styles.gutter} pt-5 md:pt-7`}>
        <p className="flex h-9 items-center font-semibold touch:h-11">Longhand</p>
        <div className="mt-3 h-9 touch:h-11 sm:hidden" />
        <p role="status" className="mt-6 text-xl leading-snug text-ink-soft max-sm:min-h-[2lh] md:mt-8">Fetching your books</p>
        <div className="mt-4 h-9 touch:h-11" />
        <div aria-hidden="true" className="mt-2 grid gap-2 md:flex md:justify-between">
          <div className={`${control} md:w-72`} />
          <div className={`${control} md:w-72`} />
        </div>
      </header>
      {layout === "covers" && (
        <div className={`${styles.gutter} pt-4 pb-16`} aria-hidden="true">
          <div className={styles.covers}>
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className={styles.card}>
                <div className={`${styles.face} ${styles.ghost}`} />
                <div className="grid flex-1 content-start gap-2 pt-2">
                  <div className={`${styles.ghost} h-5 w-3/4 rounded-sm`} />
                  <div className={`${styles.ghost} h-4 w-1/2 rounded-sm`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
