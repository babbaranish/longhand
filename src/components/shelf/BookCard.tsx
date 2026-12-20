"use client";

import { Archive, ArchiveRestore, BookOpen, Ellipsis, Flag, Pencil, Trash2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, type CSSProperties } from "react";
import { Button, Menu } from "@/components/ui";
import type { Project } from "@/lib/types";
import { counted, GROUP_LABELS, groupOf, lastEdited, progressOfTarget } from "./format";
import type { BookChange } from "./library-query";
import styles from "./shelf.module.css";

/** One book in the covers view. Remembered between renders, because there can be hundreds. */
export const BookCard = memo(function BookCard({
  project,
  now,
  onChange,
  onStatus,
}: {
  project: Project;
  /** The writer's clock, or null before the page is live. */
  now: number | null;
  onChange: (project: Project, change: BookChange) => void;
  onStatus: (project: Project) => void;
}) {
  const router = useRouter();
  const { id, title, description, genre, cloth, coverAssetId, wordCount, targetWords, chapterCount } = project;
  const archived = project.archivedAt !== null;

  return (
    <li
      className={`${styles.card} ${styles.cloth}`}
      style={{ "--cloth": `var(--cloth-${cloth})`, "--cloth-ink": `var(--cloth-${cloth}-ink)` } as CSSProperties}
    >
      <div className={styles.face} aria-hidden="true">
        <span className={styles.frame} />
        <span className={styles.faceTitle}>{title}</span>
        {coverAssetId && (
          // Unoptimized: the image optimizer has no session, so it could not read a private cover.
          <Image
            src={`/api/assets/${coverAssetId}`}
            alt=""
            fill
            unoptimized
            className="object-cover"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        )}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex items-start justify-between gap-1">
          <h2 className="line-clamp-2 min-w-0 pt-1 font-serif text-lg leading-snug font-medium wrap-anywhere" title={title}>
            {project.deletedAt ? (
              title
            ) : (
              <Link id={`book-${id}`} href={`/projects/${id}`} prefetch={false} className={styles.cardLink}>{title}</Link>
            )}
          </h2>
          {!project.deletedAt && (
            <span className="relative z-1 -mr-1 -mb-1 shrink-0 touch:-mb-3">
              <Menu
                label={`Actions for ${title}`}
                trigger={
                  <span className="inline-flex size-9 items-center justify-center touch:size-11">
                    <Ellipsis size={18} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                }
                items={[
                  { label: "Open", icon: BookOpen, onSelect: () => router.push(`/projects/${id}`) },
                  { label: "Edit details", icon: Pencil, onSelect: () => router.push(`/projects/${id}/details`) },
                  { label: "Change status", icon: Flag, onSelect: () => onStatus(project) },
                  archived
                    ? { label: "Unarchive", icon: ArchiveRestore, onSelect: () => onChange(project, { archived: false }) }
                    : { label: "Archive", icon: Archive, onSelect: () => onChange(project, { archived: true }) },
                  { label: "Delete", icon: Trash2, danger: true, onSelect: () => onChange(project, { deleted: true }) },
                ]}
              />
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-ink-soft">
          {GROUP_LABELS[groupOf(project)]}
          {genre && `, ${genre}`}
        </p>
        {description && <p className="mt-2 line-clamp-2 font-serif leading-normal wrap-anywhere">{description}</p>}
        <p className="mt-2 tabular-nums">{progressOfTarget(wordCount, targetWords)}</p>
        {targetWords !== null && (
          <div aria-hidden="true" className="mt-1 h-1 overflow-hidden rounded-sm bg-line forced-colors:border">
            <div
              className="h-full bg-green forced-colors:bg-[CanvasText]"
              style={{ width: `${Math.min(100, (wordCount / targetWords) * 100)}%` }}
            />
          </div>
        )}
        <p className="mt-2 flex flex-wrap gap-x-3 text-ink-soft tabular-nums">
          <span>{counted(chapterCount, "chapter")}</span>
          {now !== null && <span>{lastEdited(project.updatedAt, now)}</span>}
        </p>
        {project.deletedAt && (
          <Button
            id={`book-${id}`}
            variant="outline"
            className="mt-3 touch:h-11"
            aria-label={`Restore ${title}`}
            onClick={() => onChange(project, { deleted: false })}
          >
            Restore
          </Button>
        )}
      </div>
    </li>
  );
});
