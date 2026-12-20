import { describe, expect, it } from "vitest";
import { keyboardIsUp } from "@/components/workspace/keyboard";

describe("keyboardIsUp", () => {
  const phone = { sides: [390, 844] as [number, number], sideways: false, typing: true };

  it("sees the keyboard, upright and sideways, however the browser reports the screen's sides", () => {
    expect(keyboardIsUp({ ...phone, seen: 410 })).toBe(true);
    expect(keyboardIsUp({ ...phone, seen: 180, sideways: true })).toBe(true);
    expect(keyboardIsUp({ ...phone, seen: 180, sideways: true, sides: [844, 390] })).toBe(true);
  });

  it("is not fooled by the browser's own bars or by a short window nobody types in", () => {
    expect(keyboardIsUp({ ...phone, seen: 664 })).toBe(false);
    expect(keyboardIsUp({ ...phone, seen: 300, sideways: true })).toBe(false);
    expect(keyboardIsUp({ ...phone, seen: 410, typing: false })).toBe(false);
  });
});
