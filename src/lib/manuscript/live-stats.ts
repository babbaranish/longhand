"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { TextStats } from "@/lib/types";
import { sessions } from "./browser";

const onCounts = (onChange: () => void) => sessions().onCounts(onChange);

/** The open draft's numbers, counted on every change. null while the draft is not open here. */
export function useLiveStats(documentId: string | null): TextStats | null {
  return useSyncExternalStore(
    onCounts,
    () => (documentId === null ? null : sessions().stats(documentId)),
    () => null,
  );
}

/** Words in the open draft that are not in the server's last count of it. Below zero after deleting. */
export function useUnsavedWords(documentId: string | null): number {
  return useSyncExternalStore(
    onCounts,
    () => (documentId === null ? 0 : sessions().unsavedWords(documentId)),
    () => 0,
  );
}

/**
 * Today's words, with what is typed but not saved yet. null until a draft of this book has heard from the server.
 * Without a project, `project` is 0. Use it on the page that shows the book: the drafts open there are taken as its own.
 */
export function useLiveToday(projectId: string | null): { project: number; all: number } | null {
  const subscribe = useCallback((onChange: () => void) => sessions().onCounts(onChange, projectId), [projectId]);
  const project = useSyncExternalStore(subscribe, () => (projectId === null ? 0 : sessions().today(projectId)), () => null);
  const all = useSyncExternalStore(subscribe, () => sessions().today(null), () => null);
  return useMemo(() => (project === null || all === null ? null : { project, all }), [project, all]);
}
