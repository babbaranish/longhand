"use client";

import { X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button, IconButton } from "@/components/ui";
import type { Project } from "@/lib/types";
import { lastOpened, progressOfTarget, STATUS_LABELS, TYPE_LABELS } from "./format";
import styles from "./shelf.module.css";

export type ShelfView = "active" | "archived" | "deleted";
export type BookChange = { archived: boolean } | { deleted: boolean };

const link =
  "inline-flex h-9 shrink-0 items-center rounded-sm px-3 text-sm font-medium text-ink transition-[background-color] duration-150 ease-out hover:bg-ink/8 active:bg-ink/12 max-md:h-11";

export function BookDetails({
  project,
  view,
  opening,
  changing,
  onOpenBook,
  onChange,
  onClose,
}: {
  project: Project;
  view: ShelfView;
  opening: boolean;
  changing: boolean;
  onOpenBook: () => void;
  onChange: (change: BookChange) => void;
  onClose: () => void;
}) {
  const { id, title, subtitle, type, status, genre, wordCount, targetWords, synopsis, coverAssetId } = project;
  const excerpt = synopsis || project.description;

  return (
    <section className={styles.panel} aria-label={`About ${title}`}>
      <div className={styles.cover}>
        <span className={styles.frame} />
        {coverAssetId && (
          // Unoptimized: the image optimizer has no session, so it could not read a private cover.
          <Image
            src={`/api/assets/${coverAssetId}`}
            alt={`Cover of ${title}`}
            fill
            unoptimized
            className="object-cover"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        )}
      </div>
      <div className={`${styles.facts} min-w-0 flex-1`}>
        <div className="flex items-start justify-between gap-2">
          <h2
            className={`line-clamp-2 min-w-0 pt-1 font-serif leading-tight font-medium wrap-anywhere ${title.length > 40 ? "text-xl" : "text-2xl"}`}
            title={title}
          >
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        </div>
        {subtitle && <p className="mt-1 truncate font-serif text-ink-soft italic">{subtitle}</p>}
        <p className="mt-3 text-sm tabular-nums">{progressOfTarget(wordCount, targetWords)}</p>
        <p className="mt-0.5 truncate text-sm text-ink-soft">
          {STATUS_LABELS[status]}, {genre ? `${genre.toLowerCase()} ` : ""}
          {TYPE_LABELS[type].toLowerCase()}
        </p>
        <p className="mt-0.5 text-sm text-ink-soft" suppressHydrationWarning>
          {lastOpened(project.lastOpenedAt)}
        </p>
        {excerpt && <p className="mt-3 line-clamp-3 font-serif text-[0.9375rem] leading-normal">{excerpt}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-1">
          {view === "deleted" ? (
            <Button busy={changing} onClick={() => onChange({ deleted: false })}>Restore</Button>
          ) : (
            <>
              <Button busy={opening} disabled={changing} onClick={onOpenBook}>Open</Button>
              <Link href={`/projects/${id}/details`} className={link}>Book details</Link>
              <Button
                variant="quiet"
                className="px-3"
                disabled={changing}
                onClick={() => onChange({ archived: view === "active" })}
              >
                {view === "active" ? "Archive" : "Unarchive"}
              </Button>
              <Button variant="danger" className="px-3" disabled={changing} onClick={() => onChange({ deleted: true })}>
                Delete
              </Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
