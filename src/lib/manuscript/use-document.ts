"use client";

import { useCallback, useSyncExternalStore } from "react";
import { sessions } from "./browser";
import { LOADING, type DocumentView } from "./session";

export type { DocumentView, SaveState } from "./session";

/** A chapter's text, kept in step with this browser's copy, other windows and the server. */
export function useDocument(nodeId: string): DocumentView {
  const subscribe = useCallback((onChange: () => void) => sessions().open(nodeId, onChange), [nodeId]);
  return useSyncExternalStore(
    subscribe,
    () => sessions().view(nodeId),
    () => LOADING,
  );
}
