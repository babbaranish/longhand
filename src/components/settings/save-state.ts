// Framework-free state for "saving / saved / error". The screen shows it, but only errors and recovery are announced.

export type SaveKind = "idle" | "saving" | "saved" | "error";

export interface SaveState {
  kind: SaveKind;
  message?: string;
  /** True for the first save after a failure. The screen announces it once. */
  recovered: boolean;
  /** True from a failure until the next successful save. */
  afterError: boolean;
}

export const IDLE_SAVE: SaveState = { kind: "idle", recovered: false, afterError: false };

export function nextSaveState(prev: SaveState, kind: SaveKind, message?: string): SaveState {
  if (kind === "error") return { kind, message, recovered: false, afterError: true };
  if (kind === "saved") return { kind, recovered: prev.afterError, afterError: false };
  return { kind, recovered: false, afterError: prev.afterError };
}
