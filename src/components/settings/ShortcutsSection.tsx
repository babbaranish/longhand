"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { display, findConflict, fromEvent } from "@/lib/editor/shortcuts";
import { DEFAULT_PREFERENCES, SHORTCUT_ACTIONS, type Preferences, type ShortcutAction } from "@/lib/types";
import { Keys } from "./Keys";
import { Section } from "./PageFrame";
import type { SavePreferences } from "./usePreferences";

const LABELS: Record<ShortcutAction, string> = {
  focusMode: "Focus mode",
  search: "Search",
  newChapter: "New chapter",
  saveVersion: "Save a version",
  toggleChapters: "Show or hide chapters",
  toggleTools: "Show or hide tools",
  sceneBreak: "Scene break",
  comment: "Comment on the selected words",
  checkWord: "Suggestions for the underlined word",
};

export function ShortcutsSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [notice, setNotice] = useState<{ action: ShortcutAction; message: string } | null>(null);

  useEffect(() => {
    if (!recording) return;
    const action = recording;
    function onKey(event: KeyboardEvent) {
      // Tab leaves the recorder, so keyboard users are never trapped here.
      if (event.key === "Tab") {
        setRecording(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(null);
        return;
      }
      const keys = fromEvent(event);
      if (!keys) return;
      setRecording(null);
      const conflict = findConflict(keys, prefs.shortcuts);
      if (conflict && conflict !== action) {
        setNotice({ action, message: `${display(keys)} is already used for ${LABELS[conflict]}. Pick another key.` });
        return;
      }
      setNotice(null);
      void save({ shortcuts: { ...prefs.shortcuts, [action]: keys } });
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, prefs.shortcuts, save]);

  function reset() {
    setNotice(null);
    void save({ shortcuts: DEFAULT_PREFERENCES.shortcuts });
  }

  return (
    <Section id="shortcuts" title="Shortcuts">
      <p role="status" className="text-sm text-ink-soft">
        {recording ? `Press the new keys for ${LABELS[recording]}. Escape cancels.` : ""}
      </p>
      <ul className="grid">
        {SHORTCUT_ACTIONS.map((action) => (
          <li key={action} className="grid gap-1 border-b border-line py-3">
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm">{LABELS[action]}</span>
              <div className="flex items-center gap-2">
                <span className="text-sm text-ink-soft">
                  {recording === action ? "Press the new keys" : <Keys keys={prefs.shortcuts[action]} />}
                </span>
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Change the shortcut for ${LABELS[action]}`}
                  onClick={() => {
                    setNotice(null);
                    setRecording(action);
                  }}
                >
                  Change
                </Button>
              </div>
            </div>
            {notice?.action === action && (
              <p role="alert" className="text-sm text-danger">
                {notice.message}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div>
        <Button variant="quiet" onClick={reset}>
          Reset shortcuts
        </Button>
      </div>
    </Section>
  );
}
