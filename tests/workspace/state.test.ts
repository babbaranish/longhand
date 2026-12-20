import { describe, expect, it } from "vitest";
import { readLayout, shortcutFor, spoken } from "@/components/workspace/state";
import { DEFAULT_PREFERENCES, type ShortcutAction } from "@/lib/types";

describe("readLayout", () => {
  it("remembers the panel and the chapter list", () => {
    const layout = { chapters: false, panel: "notes", lastPanel: "notes" } as const;
    expect(readLayout(JSON.stringify(layout))).toEqual(layout);
  });

  it("starts with the chapters open and no panel when nothing usable is stored", () => {
    const start = { chapters: true, panel: null, lastPanel: "search" };
    for (const text of [null, "", "{", "null", '{"panel":"gone","chapters":"yes","lastPanel":4}']) expect(readLayout(text)).toEqual(start);
  });
});

describe("spoken", () => {
  const say = (states: Parameters<typeof spoken>[1][]) => {
    let trouble = false;
    return states.map((state) => {
      const next = spoken(trouble, state, state === "error" ? "The server said no." : null);
      trouble = next.trouble;
      return next.say;
    });
  };

  it("never speaks for ordinary saving", () => {
    expect(say(["loading", "saved", "saving", "saved"])).toEqual([null, null, null, null]);
  });

  it("speaks when the connection goes and when everything is saved again", () => {
    expect(say(["offline", "saving", "saved", "saved"])).toEqual([
      "Saved on this device, will sync when you are back online.", null, "Everything is saved again.", null,
    ]);
  });

  it("speaks an error with its reason", () => {
    expect(say(["error"])).toEqual(["Problem saving. The server said no."]);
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
});
