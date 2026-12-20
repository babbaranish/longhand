"use client";

import { useCallback, useSyncExternalStore } from "react";
import { sessions } from "./browser";
import { LOADING, type DocumentView } from "./session";

export type { DocumentView } from "./session";

/** A chapter's text, kept in step with this browser's copy, other windows and the server. */
export function useDocument(documentId: string): DocumentView {
  const subscribe = useCallback((onChange: () => void) => sessions().open(documentId, onChange), [documentId]);
  return useSyncExternalStore(
    subscribe,
    () => sessions().view(documentId),
    () => LOADING,
  );
}
