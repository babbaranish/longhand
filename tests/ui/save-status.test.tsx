import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ago, isKept, SaveStatus } from "@/components/ui/SaveStatus";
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

  it("is calm about a draft that waits in this browser for the server, and about nothing else", () => {
    const waiting = { ...IDLE, phase: "failed", error: "Longhand can't reach the server. Your words are kept in this browser and will be sent when the connection is back." } as const;
    expect(isKept(waiting)).toBe(true);
    expect(isKept({ ...waiting, phase: "saved" })).toBe(false);
    expect(isKept({ ...waiting, error: "Your latest changes are only in this tab, so keep it open. Longhand can't reach the server. Your text will be sent when the connection is back." })).toBe(false);
    const html = renderToStaticMarkup(<SaveStatus info={waiting} kept />);
    expect(html).toContain("Offline, kept in this browser");
    expect(html).not.toContain("Save failed");
    expect(html).not.toContain("text-danger");
    expect(render(waiting)).toContain("text-danger");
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
