import { matches, type KeyPress } from "@/lib/editor/shortcuts";
import type { SaveInfo, SavePhase } from "@/lib/save-info";
import { SHORTCUT_ACTIONS, TOOL_PANELS, type ShortcutAction, type ToolPanel } from "@/lib/types";

/** What this browser keeps for itself. */
export const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is full or switched off. The next visit starts from the beginning, which is no loss.
  }
};

/** How the desk is arranged on this device. */
export interface Layout {
  chapters: boolean;
  panel: Panel | null;
  lastPanel: Panel;
}

/** The outline is listed with the tools but opens in the page's place. */
export type Panel = Exclude<ToolPanel, "outline">;
const isPanel = (value: unknown): value is Panel => value !== "outline" && (TOOL_PANELS as readonly unknown[]).includes(value);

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

const FURTHEST: SavePhase[] = ["idle", "loading", "saved", "saving", "unsaved", "failed"];

/** One state for two things that are saved apart: the one that is further from safe. */
export function joinSaves(a: SaveInfo, b: SaveInfo): SaveInfo {
  const phase = FURTHEST[Math.max(FURTHEST.indexOf(a.phase), FURTHEST.indexOf(b.phase))];
  const there = [a, b].filter((info) => info.phase === phase);
  const retries = there.flatMap((info) => info.onRetry ?? []);
  return {
    phase,
    savedAt: there.reduce<string | null>((last, { savedAt }) => (savedAt && (!last || savedAt > last) ? savedAt : last), null),
    manual: there.some((info) => info.manual),
    error: there.find((info) => info.error)?.error ?? null,
    // Until there is text, the page itself says what is wrong with it.
    warning: [a, b].find((info) => info.warning && info.phase !== "loading")?.warning ?? null,
    onRetry: retries.length ? () => retries.forEach((retry) => retry()) : undefined,
  };
}

/** Opens the outline and goes back. Not one of the writer's own shortcuts, which win when they use the same keys. */
export const OUTLINE_KEYS = "Mod-Alt-o";

export function shortcutFor(
  event: KeyPress, shortcuts: Record<ShortcutAction, string>, inText: boolean, mac?: boolean,
): ShortcutAction | null {
  // Elsewhere these keys belong to what has the focus: they also add a note in the notes panel.
  return SHORTCUT_ACTIONS.find((action) => (action !== "sceneBreak" || inText) && matches(event, shortcuts[action], mac)) ?? null;
}
