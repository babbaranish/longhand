"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import type { Preferences } from "@/lib/types";
import { createPreferenceQueue } from "./preference-queue";
import { IDLE_SAVE, nextSaveState, type SaveState } from "./save-state";

export type SavePreferences = (patch: Partial<Preferences>) => Promise<boolean>;

/**
 * Applies each change at once and sends it, one request at a time, in order (see preference-queue.ts).
 * A change the server refuses is undone. save resolves to false when its change was undone, so callers
 * can react; the page's values always follow the queue.
 */
export function usePreferences(initial: Preferences) {
  const [prefs, setPrefs] = useState(initial);
  const [state, setState] = useState<SaveState>(IDLE_SAVE);
  const [queue] = useState(() =>
    createPreferenceQueue<Preferences>(initial, {
      send: async (patch) => {
        await api("/api/preferences", { method: "PATCH", body: patch });
      },
      onValues: setPrefs,
      onStatus: (kind) =>
        setState((prev) =>
          nextSaveState(
            prev,
            kind,
            kind === "error" ? "Could not save that change, so it was undone. Try again." : undefined,
          ),
        ),
    }),
  );

  return { prefs, save: queue.save, preview: queue.preview, state };
}
