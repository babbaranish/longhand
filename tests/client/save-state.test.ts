import { describe, expect, it } from "vitest";
import { IDLE_SAVE, nextSaveState } from "@/components/settings/save-state";

describe("nextSaveState", () => {
  it("says recovered only on the first save after an error", () => {
    let state = IDLE_SAVE;
    state = nextSaveState(state, "saving");
    state = nextSaveState(state, "error", "Could not save.");
    expect(state).toMatchObject({ kind: "error", message: "Could not save.", recovered: false });

    state = nextSaveState(state, "saving");
    expect(state.recovered).toBe(false);
    state = nextSaveState(state, "saved");
    expect(state).toMatchObject({ kind: "saved", recovered: true });

    state = nextSaveState(state, "saving");
    state = nextSaveState(state, "saved");
    expect(state.recovered).toBe(false);
  });

  it("does not say recovered for saves that never failed", () => {
    expect(nextSaveState(IDLE_SAVE, "saved")).toMatchObject({ kind: "saved", recovered: false });
  });
});
