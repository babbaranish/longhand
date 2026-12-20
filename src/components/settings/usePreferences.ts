"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import type { Preferences } from "@/lib/types";
import { createPreferenceQueue } from "./preference-queue";

export type SavePreferences = (patch: Partial<Preferences>) => Promise<boolean>;

/**
 * Applies each change at once and sends it, one request at a time, in order (see preference-queue.ts).
 * A change the server refuses is undone. save resolves to false when its change was undone, so callers
 * can react; the page's values always follow the queue. saveInfo is for <SaveStatus>.
 */
export function usePreferences(initial: Preferences) {
  const [prefs, setPrefs] = useState(initial);
  const [saveInfo, setSaveInfo] = useState<SaveInfo>(IDLE);
  const [queue] = useState(() => {
    const created = createPreferenceQueue<Preferences>(initial, {
      send: async (patch) => {
        await api("/api/preferences", { method: "PATCH", body: patch });
      },
      onValues: setPrefs,
      onStatus: (status) => {
        if (status === "error") {
          const error = "Could not save that change, so it was undone. Try again.";
          setSaveInfo({ ...IDLE, phase: "failed", error, onRetry: created.retry });
        } else {
          setSaveInfo({ ...IDLE, phase: status, savedAt: status === "saved" ? new Date().toISOString() : null });
        }
      },
    });
    return created;
  });

  return { prefs, save: queue.save, preview: queue.preview, saveInfo };
}
