import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ago, SaveStatus } from "@/components/ui/SaveStatus";
import { IDLE, type SaveInfo } from "@/lib/save-info";

const render = (info: Partial<SaveInfo>) => renderToStaticMarkup(<SaveStatus info={{ ...IDLE, ...info }} />);
const spoken = (html: string) => /role="status"[^>]*>([^<]*)</.exec(html)![1];

describe("SaveStatus", () => {
  it("speaks only of failures and of saves the writer asked for", () => {
    expect(spoken(render({ phase: "unsaved" }))).toBe("");
    expect(spoken(render({ phase: "saving" }))).toBe("");
    expect(spoken(render({ phase: "saved" }))).toBe("");
    expect(spoken(render({ phase: "saved", manual: true }))).toBe("Saved manually");
    expect(spoken(render({ phase: "failed", error: "No connection." }))).toBe("Save failed. No connection.");
  });

  it("offers to retry only after a failure", () => {
    const onRetry = () => {};
    expect(render({ phase: "failed", onRetry })).toContain("Retry");
    expect(render({ phase: "saved", onRetry })).not.toContain("Retry");
  });

  it("shows a warning next to a save that worked", () => {
    const html = render({ phase: "saved", warning: "No copy here." });
    expect(html).toContain("Saved automatically");
    expect(html).toContain("No copy here.");
  });
});

it("says how long ago in few words", () => {
  const at = "2026-06-10T12:00:00.000Z";
  const after = (minutes: number) => ago(at, Date.parse(at) + minutes * 60_000);
  expect([-1, 0, 0.9, 1, 59, 60, 1_439].map(after)).toEqual([
    "just now", "just now", "just now", "1 min ago", "59 min ago", "1 hr ago", "23 hr ago",
  ]);
  expect(after(3 * 1_440)).toMatch(/^Jun \d+, 2026$/);
});
