import { describe, expect, it } from "vitest";
import { entrySave } from "@/components/workspace/other-saves";
import type { DraftState } from "@/lib/entry-draft";

const state = (phase: DraftState["phase"], more: Partial<DraftState> = {}) =>
  ({ entry: { kind: "note", title: "Tides" }, phase, error: null, manual: false, savedAt: null, problems: {}, ...more }) as DraftState;

describe("what a note adds to the bar", () => {
  it("is nothing once it is saved, and what is wrong with its name when it is not", () => {
    expect(entrySave(state("saved"))).toBeNull();
    expect(entrySave(state("idle"))).toBeNull();
    expect(entrySave(state("saving"))).toMatchObject({ phase: "saving", error: null });
    expect(entrySave(state("failed", { error: "No connection." }))).toMatchObject({
      phase: "failed", error: "The note “Tides” was not saved. No connection.",
    });
  });

  it("stays failed while it tries again by itself, but not when the writer asks", () => {
    const failed = entrySave(state("failed", { error: "No." }))!;
    expect(entrySave(state("saving"), failed)).toBe(failed);
    expect(entrySave(state("unsaved"), failed)).toBe(failed);
    expect(entrySave(state("saving", { manual: true }), failed)).toMatchObject({ phase: "saving" });
    expect(entrySave(state("saved"), failed)).toBeNull();
  });
});
