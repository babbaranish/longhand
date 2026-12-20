import { describe, expect, it, vi } from "vitest";
import { joinSaves, OUTLINE_KEYS, readLayout, shortcutFor } from "@/components/workspace/state";
import { findConflict } from "@/lib/editor/shortcuts";
import { IDLE, type SaveInfo } from "@/lib/save-info";
import { DEFAULT_PREFERENCES, type ShortcutAction } from "@/lib/types";

describe("readLayout", () => {
  it("remembers the panel and the chapter list", () => {
    const layout = { chapters: false, panel: "notes", lastPanel: "notes" } as const;
    expect(readLayout(JSON.stringify(layout))).toEqual(layout);
  });

  it("starts with the chapters open and no panel when nothing usable is stored", () => {
    const start = { chapters: true, panel: null, lastPanel: "search" };
    for (const text of [null, "", "{", "null", '{"panel":"gone","chapters":"yes","lastPanel":4}', '{"panel":"outline","lastPanel":"outline"}']) expect(readLayout(text)).toEqual(start);
  });
});

describe("joinSaves", () => {
  const info = (phase: SaveInfo["phase"], more: Partial<SaveInfo> = {}): SaveInfo => ({ ...IDLE, phase, ...more });

  it("says what is furthest from safe, whichever side it is on", () => {
    const order = ["idle", "loading", "saved", "saving", "unsaved", "failed"] as const;
    order.forEach((worse, i) => order.slice(0, i + 1).forEach((better) => {
      expect(joinSaves(info(worse), info(better)).phase).toBe(worse);
      expect(joinSaves(info(better), info(worse)).phase).toBe(worse);
    }));
  });

  it("keeps the reason of a failure beside something that is saved, and retries everything that failed", () => {
    const text = vi.fn();
    const titles = vi.fn();
    const one = joinSaves(info("saved", { onRetry: text }), info("failed", { error: "No.", onRetry: titles }));
    expect(one.error).toBe("No.");
    one.onRetry?.();
    expect([text, titles].map((retry) => retry.mock.calls.length)).toEqual([0, 1]);
    joinSaves(info("failed", { onRetry: text }), info("failed", { onRetry: titles })).onRetry?.();
    expect([text, titles].map((retry) => retry.mock.calls.length)).toEqual([1, 2]);
  });

  it("takes the latest time, and shows a warning although everything is saved", () => {
    const both = joinSaves(
      info("saved", { savedAt: "2026-01-01T10:00:00Z", manual: true, warning: "Only on the server." }),
      info("saved", { savedAt: "2026-01-01T11:00:00Z" }),
    );
    expect(both).toMatchObject({ savedAt: "2026-01-01T11:00:00Z", manual: true, warning: "Only on the server." });
    expect(joinSaves(info("loading", { warning: "Not stored here." }), info("saved")).warning).toBeNull();
  });
});

describe("shortcutFor", () => {
  const press = (key: string, code: string, held: Partial<Record<"ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) =>
    ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held });
  const keys = DEFAULT_PREFERENCES.shortcuts;

  it("finds the action for the writer's keys", () => {
    expect(shortcutFor(press("s", "KeyS", { ctrlKey: true }), keys, true, false)).toBe("saveVersion");
    expect(shortcutFor(press("s", "KeyS"), keys, true, false)).toBeNull();
  });

  it("only takes the scene break key inside the text, because notes use the same one", () => {
    const enter = press("Enter", "Enter", { ctrlKey: true });
    expect(shortcutFor(enter, keys, true, false)).toBe("sceneBreak");
    expect(shortcutFor(enter, keys, false, false)).toBeNull();
  });

  it("takes nothing for an action without keys", () => {
    const none = Object.fromEntries(Object.keys(keys).map((action) => [action, ""])) as Record<ShortcutAction, string>;
    expect(shortcutFor(press("f", "KeyF", { ctrlKey: true }), none, true, false)).toBeNull();
  });

  it("leaves the outline's keys free", () => {
    expect(findConflict(OUTLINE_KEYS, keys)).toBeNull();
  });
});
