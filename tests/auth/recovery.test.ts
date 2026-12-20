import "./env";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateRecoveryCodes, hashRecoveryCode } from "@/server/services/recovery";

describe("recovery codes", () => {
  it("makes ten different codes of 80 bits each, in readable groups", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    // 16 characters from a 32-letter alphabet is 80 bits.
    for (const code of codes) expect(code).toMatch(/^([0-9a-hjkmnp-tv-z]{4}-){3}[0-9a-hjkmnp-tv-z]{4}$/);
  });

  it("uses the whole alphabet", () => {
    const seen = new Set(Array.from({ length: 50 }, generateRecoveryCodes).flat().join("").replaceAll("-", ""));
    expect(seen.size).toBe(32);
  });

  it("stores a SHA-256 hash, never the code", () => {
    expect(hashRecoveryCode("0123-4567-89ab-cdef")).toBe(createHash("sha256").update("0123456789abcdef").digest("hex"));
  });

  it("forgives how a code is typed back", () => {
    const hash = hashRecoveryCode("01ab-cdef-ghjk-mnpq");
    expect(hashRecoveryCode(" 01AB CDEF ghjk mnpq ")).toBe(hash);
    expect(hashRecoveryCode("oiabcdefghjkmnpq")).toBe(hash);
    expect(hashRecoveryCode("olab-cdef-ghjk-mnpq")).toBe(hash);
    expect(hashRecoveryCode("01ab-cdef-ghjk-mnpr")).not.toBe(hash);
  });
});
