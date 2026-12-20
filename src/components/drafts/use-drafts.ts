"use client";

import { useSyncExternalStore } from "react";
import { sessions } from "@/lib/manuscript/browser";
import type { Draft } from "@/lib/types";
import { DraftList, type DraftResult, type DraftsState, NOTHING } from "./draft-list";

const lists = new Map<string, DraftList>();

function listOf(nodeId: string): DraftList {
  const known = lists.get(nodeId);
  if (known) return known;
  const list = new DraftList(nodeId);
  // The server draws pages for anyone, so it keeps nothing.
  if (typeof window !== "undefined") lists.set(nodeId, list);
  return list;
}

/** A chapter's drafts. Everything that asks for the same chapter sees the same list and each other's changes. */
export function useDrafts(nodeId: string): DraftsState & { list: DraftList } {
  const list = listOf(nodeId);
  return { ...useSyncExternalStore(list.subscribe, list.get, () => NOTHING), list };
}

/** Brings a deleted draft back, also for this window if it is open here. */
export async function restoreDraft(list: DraftList, draft: Draft): Promise<DraftResult> {
  const result = await list.putBack(draft);
  await sessions().view(draft.id).pull().catch(() => {});
  return result;
}

/** Resolves when the server has all of a draft's text, also what this browser kept from an earlier visit. */
export async function sendText(documentId: string): Promise<void> {
  const leave = sessions().open(documentId, () => {});
  try {
    await sessions().view(documentId).flush();
  } finally {
    leave();
  }
}
