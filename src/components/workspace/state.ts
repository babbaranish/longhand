import { matches, type KeyPress } from "@/lib/editor/shortcuts";
import type { SaveState } from "@/lib/manuscript/use-document";
import { SHORTCUT_ACTIONS, TOOL_PANELS, type ShortcutAction, type ToolPanel } from "@/lib/types";

/** How the desk is arranged on this device. */
export interface Layout {
  chapters: boolean;
  panel: ToolPanel | null;
  lastPanel: ToolPanel;
}

const isPanel = (value: unknown): value is ToolPanel => (TOOL_PANELS as readonly unknown[]).includes(value);

export function readLayout(text: string | null): Layout {
  let saved: Partial<Record<keyof Layout, unknown>> | null = null;
  try {
    saved = JSON.parse(text ?? "null");
  } catch {
    // Not ours, or cut short. The usual arrangement is fine.
  }
  return {
    chapters: saved?.chapters !== false,
    panel: isPanel(saved?.panel) ? saved.panel : null,
    lastPanel: isPanel(saved?.lastPanel) ? saved.lastPanel : "search",
  };
}

export const OFFLINE = "Saved on this device, will sync when you are back online";
export const PROBLEM = "Problem saving";

/** What a screen reader hears. Ordinary saving is silent: it happens every few seconds. */
export function spoken(trouble: boolean, state: SaveState, error: string | null): { trouble: boolean; say: string | null } {
  if (state === "offline") return { trouble: true, say: `${OFFLINE}.` };
  if (state === "error") return { trouble: true, say: `${PROBLEM}. ${error ?? ""}`.trim() };
  if (state === "saved" && trouble) return { trouble: false, say: "Everything is saved again." };
  return { trouble, say: null };
}

export function shortcutFor(
  event: KeyPress, shortcuts: Record<ShortcutAction, string>, inText: boolean, mac?: boolean,
): ShortcutAction | null {
  // Elsewhere these keys belong to what has the focus: they also add a note in the notes panel.
  return SHORTCUT_ACTIONS.find((action) => (action !== "sceneBreak" || inText) && matches(event, shortcuts[action], mac)) ?? null;
}
