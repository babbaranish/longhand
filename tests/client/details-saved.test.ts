import { expect, it, vi } from "vitest";
import { detailsSaved, newest, onDetailsSaved } from "@/components/details/details-saved";
import type { Project } from "@/lib/types";

const version = (title: string, updatedAt: string) => ({ id: "book", title, updatedAt }) as Project;

it("gives the newest version of a book, and tells the library about each save", () => {
  const told = vi.fn();
  const stop = onDetailsSaved(told);
  const loaded = version("Old", "2026-01-01T10:00:00.000Z");
  expect(newest(loaded)).toBe(loaded);
  detailsSaved(version("New", "2026-01-01T11:00:00.000Z"));
  // An answer that comes late must not bring back an older version.
  detailsSaved(version("Late", "2026-01-01T10:30:00.000Z"));
  expect(newest(loaded).title).toBe("New");
  expect(newest(version("Newer", "2026-01-01T12:00:00.000Z")).title).toBe("Newer");
  stop();
  detailsSaved(version("Last", "2026-01-01T13:00:00.000Z"));
  expect(told).toHaveBeenCalledTimes(2);
});
