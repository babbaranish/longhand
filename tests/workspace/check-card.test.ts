import { describe, expect, it } from "vitest";
import { placeCard } from "@/components/workspace/place-card";

const card = { width: 320, height: 200 };
const wide = { top: 48, bottom: 800, width: 1200 };
const barAtTop = { top: 50, bottom: 98 };

describe("placeCard", () => {
  it("sits just below the word", () => {
    expect(placeCard({ top: 300, bottom: 330, left: 400 }, card, barAtTop, wide)).toEqual({ top: 334, left: 400 });
  });

  it("goes above a word near the bottom", () => {
    expect(placeCard({ top: 700, bottom: 730, left: 400 }, card, barAtTop, wide)).toEqual({ top: 496, left: 400 });
  });

  it("stays on a narrow screen, clear of the toolbar at the bottom", () => {
    const phone = { top: 48, bottom: 844, width: 390 };
    const place = placeCard({ top: 600, bottom: 630, left: 340 }, card, { top: 796, bottom: 844 }, phone)!;
    expect(place.left + card.width).toBeLessThanOrEqual(390);
    expect(place.top + card.height).toBeLessThanOrEqual(600);
  });

  it("goes away with a word that is scrolled under the toolbar or off the page", () => {
    expect(placeCard({ top: 60, bottom: 90, left: 400 }, card, barAtTop, wide)).toBeNull();
    expect(placeCard({ top: 810, bottom: 840, left: 400 }, card, barAtTop, wide)).toBeNull();
    expect(placeCard({ top: 90, bottom: 120, left: 400 }, card, barAtTop, wide)).not.toBeNull();
  });

  it("goes away under the bar above the page when the toolbar is at the bottom", () => {
    const phone = { top: 48, bottom: 844, width: 390 };
    expect(placeCard({ top: 10, bottom: 40, left: 20 }, card, { top: 796, bottom: 844 }, phone)).toBeNull();
  });
});
