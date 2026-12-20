import { describe, expect, it } from "vitest";
import { placeMenu } from "@/components/ui/position";

const viewport = { width: 400, height: 800 };
const menu = { width: 160, height: 200 };

describe("placeMenu", () => {
  it("opens below the trigger with a 4px gap", () => {
    expect(placeMenu({ top: 100, bottom: 136, left: 50 }, menu, viewport)).toEqual({ top: 140, left: 50 });
  });

  it("flips above the trigger when there is no room below", () => {
    expect(placeMenu({ top: 700, bottom: 736, left: 50 }, menu, viewport)).toEqual({ top: 496, left: 50 });
  });

  it("keeps the menu inside the right edge", () => {
    expect(placeMenu({ top: 100, bottom: 136, left: 350 }, menu, viewport)).toEqual({ top: 140, left: 232 });
  });

  it("keeps the menu inside the left edge", () => {
    expect(placeMenu({ top: 100, bottom: 136, left: -20 }, menu, viewport)).toEqual({ top: 140, left: 8 });
  });

  it("never goes above the top margin when it cannot fit either way", () => {
    expect(placeMenu({ top: 10, bottom: 46, left: 50 }, { width: 160, height: 900 }, viewport)).toEqual({ top: 8, left: 50 });
  });
});
