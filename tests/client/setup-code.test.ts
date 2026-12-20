import { describe, expect, it } from "vitest";
import { setupCodeFrom } from "@/components/auth/setup-code";

describe("setupCodeFrom", () => {
  it("keeps a bare code as it is", () => {
    expect(setupCodeFrom("abc123XYZ")).toBe("abc123XYZ");
  });

  it("removes a pasted SETUP_CODE= prefix", () => {
    expect(setupCodeFrom("SETUP_CODE=abc123")).toBe("abc123");
  });

  it("removes the prefix even with spaces around it", () => {
    expect(setupCodeFrom("  SETUP_CODE=   abc123  ")).toBe("abc123");
  });

  it("removes spaces inside the code", () => {
    expect(setupCodeFrom("abc 123\tdef")).toBe("abc123def");
  });

  it("leaves text that only mentions the name alone", () => {
    expect(setupCodeFrom("my SETUP_CODE=abc")).toBe("mySETUP_CODE=abc");
  });
});
