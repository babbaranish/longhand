/** How far the latest change has come. "saved" is only ever set after the server has stored it. */
export type SavePhase = "idle" | "loading" | "unsaved" | "saving" | "saved" | "failed";

/** The one shape every editor reports to <SaveStatus>. */
export interface SaveInfo {
  phase: SavePhase;
  /** ISO time the server last stored this. null when not known. */
  savedAt: string | null;
  /** The writer asked for the last save, with the button or the shortcut. */
  manual: boolean;
  /** Why saving failed, in words for the writer. */
  error: string | null;
  /** Something to know although the server has the text, such as a browser that cannot keep its own copy. */
  warning?: string | null;
  onRetry?: () => void;
}

export const IDLE: SaveInfo = { phase: "idle", savedAt: null, manual: false, error: null };
