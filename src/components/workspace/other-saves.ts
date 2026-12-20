// What this window still has to save besides the open draft. It must show in the bar, or a note that failed to save would
// be forgotten once it is closed.
import { useRef, useSyncExternalStore } from "react";
import { subscribeEntryDrafts, type DraftState } from "@/lib/entry-draft";
import { sessions } from "@/lib/manuscript/browser";
import type { SaveInfo } from "@/lib/save-info";

const entries = new Map<string, SaveInfo>();
const listeners = new Set<() => void>();

/** null when the server has everything. Once a save failed it stays so until one worked, or every retry would blink. */
export function entrySave({ entry, phase, error, manual, savedAt, onRetry }: DraftState, before?: SaveInfo): SaveInfo | null {
  if (phase !== "failed" && phase !== "saving" && phase !== "unsaved") return null;
  if (phase !== "failed") return before?.phase === "failed" && !manual ? before : { phase, savedAt, manual: false, error: null };
  const name = entry.title.trim();
  return { phase, savedAt, manual: false, error: `The ${entry.kind}${name && ` “${name}”`} was not saved. ${error ?? ""}`.trim(), onRetry };
}

subscribeEntryDrafts((draft) => {
  if (!draft) entries.clear();
  else {
    const save = entrySave(draft.getState(), entries.get(draft.id));
    if (save) entries.set(draft.id, save);
    else entries.delete(draft.id);
  }
  listeners.forEach((listener) => listener());
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const stop = sessions().onCounts(listener);
  return () => {
    listeners.delete(listener);
    stop();
  };
};
const NONE: { raw: SaveInfo[]; named: SaveInfo[] } = { raw: [], named: [] };
/** The reason is said as if the draft was on the page. */
const ofDraft = (save: SaveInfo): SaveInfo =>
  save.error ? { ...save, error: `Another chapter or draft was not saved. ${save.error}` } : save;

/** Notes, characters and other drafts with text that the server does not have yet. */
export function useOtherSaves(documentId: string | null): SaveInfo[] {
  const last = useRef(NONE);
  const get = () => {
    const drafts = sessions().unsent(documentId);
    const raw = [...drafts, ...entries.values()];
    // Asked on every key, so nothing new is said while nothing changed.
    const { raw: before } = last.current;
    if (raw.length !== before.length || raw.some((save, i) => save !== before[i])) {
      last.current = { raw, named: [...drafts.map(ofDraft), ...entries.values()] };
    }
    return last.current;
  };
  return useSyncExternalStore(subscribe, get, () => NONE).named;
}
