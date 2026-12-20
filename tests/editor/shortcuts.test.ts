import { describe, expect, it } from "vitest";
import { display, findConflict, fromEvent, matches, type KeyPress } from "@/lib/editor/shortcuts";
import { DEFAULT_PREFERENCES } from "@/lib/types";

const press = (key: string, code: string, held: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});
const MAC = true;
const PC = false;

describe("matches", () => {
  it("reads Mod as Command on a Mac and Ctrl elsewhere", () => {
    expect(matches(press("s", "KeyS", { metaKey: true }), "Mod-s", MAC)).toBe(true);
    expect(matches(press("s", "KeyS", { ctrlKey: true }), "Mod-s", MAC)).toBe(false);
    expect(matches(press("s", "KeyS", { ctrlKey: true }), "Mod-s", PC)).toBe(true);
    expect(matches(press("s", "KeyS", { metaKey: true }), "Mod-s", PC)).toBe(false);
  });

  it("needs exactly the modifiers asked for", () => {
    expect(matches(press("F", "KeyF", { metaKey: true, shiftKey: true }), "Mod-Shift-f", MAC)).toBe(true);
    expect(matches(press("F", "KeyF", { metaKey: true, shiftKey: true }), "Mod-f", MAC)).toBe(false);
    expect(matches(press("f", "KeyF", { metaKey: true }), "Mod-Shift-f", MAC)).toBe(false);
  });

  it("sees through the characters Option types on a Mac", () => {
    expect(matches(press("Dead", "KeyN", { metaKey: true, altKey: true }), "Mod-Alt-n", MAC)).toBe(true);
    expect(matches(press("\u201C", "BracketLeft", { metaKey: true, altKey: true }), "Mod-Alt-[", MAC)).toBe(true);
  });

  it("goes by the letter typed, not its place on the keyboard", () => {
    expect(matches(press("a", "KeyQ", { metaKey: true }), "Mod-a", MAC)).toBe(true);
    expect(matches(press("a", "KeyQ", { metaKey: true }), "Mod-q", MAC)).toBe(false);
  });

  it("leaves AltGr alone, which types characters on many keyboards", () => {
    const altGr = { ...press("[", "Digit8", { ctrlKey: true, altKey: true }), getModifierState: (k: string) => k === "AltGraph" };
    expect(matches(altGr, "Mod-Alt-[", PC)).toBe(false);
  });

  it("handles named keys and the minus key", () => {
    expect(matches(press("Enter", "Enter", { metaKey: true }), "Mod-Enter", MAC)).toBe(true);
    expect(matches(press("-", "Minus", { ctrlKey: true }), "Mod--", PC)).toBe(true);
    expect(matches(press("?", "Slash", { ctrlKey: true, shiftKey: true }), "Mod-Shift-/", PC)).toBe(true);
  });

  it("never matches an empty shortcut", () => {
    expect(matches(press("", "", {}), "", MAC)).toBe(false);
  });
});

describe("fromEvent", () => {
  it("is the reverse of matches for every default", () => {
    expect(fromEvent(press("F", "KeyF", { metaKey: true, shiftKey: true }), MAC)).toBe("Mod-Shift-f");
    expect(fromEvent(press("\u02DC", "KeyN", { metaKey: true, altKey: true }), MAC)).toBe("Mod-Alt-n");
    expect(fromEvent(press("]", "BracketRight", { ctrlKey: true, altKey: true }), PC)).toBe("Mod-Alt-]");
    expect(fromEvent(press(" ", "Space", { ctrlKey: true }), MAC)).toBe("Ctrl-Space");
  });

  it("refuses keys that would get in the way of typing", () => {
    expect(fromEvent(press("f", "KeyF"), MAC)).toBeNull();
    expect(fromEvent(press("F", "KeyF", { shiftKey: true }), MAC)).toBeNull();
    expect(fromEvent(press("Dead", "KeyN", { altKey: true }), MAC)).toBeNull();
    expect(fromEvent(press("Meta", "MetaLeft", { metaKey: true }), MAC)).toBeNull();
    expect(fromEvent(press("F6", "F6"), MAC)).toBe("F6");
  });
});

describe("display", () => {
  it("reads well on both kinds of computer", () => {
    expect(display("Mod-Shift-f", MAC)).toBe("⌘⇧F");
    expect(display("Mod-Shift-f", PC)).toBe("Ctrl+Shift+F");
    expect(display("Mod-Alt-[", MAC)).toBe("⌘⌥[");
    expect(display("Mod-Enter", PC)).toBe("Ctrl+Enter");
    expect(display("Mod--", PC)).toBe("Ctrl+-");
    expect(display("Mod-ArrowUp", MAC)).toBe("⌘Up");
  });
});

describe("findConflict", () => {
  const { shortcuts } = DEFAULT_PREFERENCES;
  it("names the action that already uses the keys, however they are written", () => {
    expect(findConflict("Mod-s", shortcuts)).toBe("saveVersion");
    expect(findConflict("Shift-Mod-F", shortcuts)).toBe("focusMode");
    expect(findConflict("Mod-j", shortcuts)).toBeNull();
  });
});
