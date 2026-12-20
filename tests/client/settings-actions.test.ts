import { describe, expect, it } from "vitest";
import { errorMessage, onlyCopiesText } from "@/components/settings/actions";
import { ApiError } from "@/lib/api";

describe("onlyCopiesText", () => {
  it("keeps one chapter as it is", () => {
    expect(onlyCopiesText([{ nodeId: "a", text: "Once upon a time." }])).toBe("Once upon a time.");
  });

  it("puts chapters in order, with a scene break between them", () => {
    expect(
      onlyCopiesText([
        { nodeId: "a", text: "First." },
        { nodeId: "b", text: "Second." },
      ]),
    ).toBe("First.\n\n* * *\n\nSecond.");
  });

  it("is empty for no chapters", () => {
    expect(onlyCopiesText([])).toBe("");
  });
});

describe("errorMessage", () => {
  it("shows the message of an error as it is", () => {
    expect(errorMessage(new Error("No passkey was made."), "fallback")).toBe("No passkey was made.");
    expect(errorMessage(new ApiError("invalid", "You are confirmed. Press the button again."), "fallback")).toBe(
      "You are confirmed. Press the button again.",
    );
  });

  it("uses the fallback when there is no usable message", () => {
    expect(errorMessage(new Error(""), "fallback")).toBe("fallback");
    expect(errorMessage("boom", "fallback")).toBe("fallback");
    expect(errorMessage(undefined, "fallback")).toBe("fallback");
  });
});
