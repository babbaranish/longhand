import { describe, expect, it } from "vitest";
import { smartText } from "@/lib/editor/typography";

/** Types the text one key at a time, as a writer would. */
function type(text: string, start = ""): string {
  let typed = start;
  for (const key of text) {
    const change = smartText(typed, key);
    typed += key;
    if (change) typed = typed.slice(0, change.from) + change.insert + typed.slice(change.to);
  }
  return typed;
}

describe("smartText", () => {
  it("curls double quotes around dialogue", () => {
    expect(type('"Go," she said. "Now."')).toBe("“Go,” she said. “Now.”");
    expect(type('("Yes")')).toBe("(“Yes”)");
  });

  it("closes a quote after a dash but opens one when none is open", () => {
    expect(type('"Wait---"')).toBe("“Wait—”");
    expect(type('He said---"go"')).toBe("He said—“go”");
  });

  it("curls single quotes and apostrophes", () => {
    expect(type("Don't 'stop' now")).toBe("Don’t ‘stop’ now");
    expect(type("\"'Go,' he said,\" she told us")).toBe("“‘Go,’ he said,” she told us");
    expect(type("the dogs' bowls")).toBe("the dogs’ bowls");
  });

  it("uses an apostrophe, not an opening quote, where letters are left out", () => {
    expect(type("'Tis late, and 'twas cold")).toBe("’Tis late, and ’twas cold");
    expect(type('"Get \'em," he said')).toBe("“Get ’em,” he said");
    expect(type("the '90s and summer of '69.")).toBe("the ’90s and summer of ’69.");
    expect(type("rock 'n' roll")).toBe("rock ’n’ roll");
  });

  it("leaves words it cannot decide as a quotation", () => {
    expect(type("'Cause of death' was blank")).toBe("‘Cause of death’ was blank");
  });

  it("makes dashes and ellipses", () => {
    expect(type("1914--18")).toBe("1914–18");
    expect(type("no---yes")).toBe("no—yes");
    expect(type("well...")).toBe("well…");
  });

  it("does not repeat a change the writer has just undone", () => {
    expect(type("-", "no--")).toBe("no---");
    expect(type(".", "well...")).toBe("well....");
  });

  it("treats a line break as the start of a line", () => {
    expect(type('"Hi"', "one\n")).toBe("one\n“Hi”");
  });
});
