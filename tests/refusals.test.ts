import { describe, expect, it } from "vitest";
import * as z from "zod";
import * as schemas from "@/lib/validation";
import { parse } from "@/server/http";

const refusal = (schema: z.ZodType, value: unknown): string | null => {
  try {
    parse(schema, value);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

describe("what a refused request says", () => {
  it("uses plain words, without the name of the field or the rule", () => {
    expect(refusal(z.object({ folder: z.string().min(1) }), { folder: "" })).toBe("Needs at least one character.");
    expect(refusal(schemas.projectCreate, { title: "a".repeat(301) })).toBe("Use 300 characters or fewer.");
    expect(refusal(schemas.projectCreate, null)).toBe("The request could not be read.");
  });

  it("never shows a validator's own text, for any request", () => {
    const wrong = [null, undefined, "", "x".repeat(1_000_001), -1, 1.5, 1e12, Number.NaN, [], Array(5_000).fill(""), {}, { x: 1 }, true];
    const all = Object.entries(schemas).flatMap(([name, schema]) => (schema instanceof z.ZodType ? [[name, schema] as const] : []));
    expect(all.length).toBeGreaterThan(10);
    let refused = 0;
    for (const [name, schema] of all) {
      const fields = schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
      for (const value of [...wrong, ...fields.flatMap((field) => wrong.map((each) => ({ [field]: each })))]) {
        const message = refusal(schema, value);
        if (message === null) continue;
        refused++;
        expect(message, name).toMatch(/^[A-Z][^:]*[.!?]$/);
        expect(message, name).not.toMatch(/Too (big|small)|Invalid|expected|received|Unrecognized|[<>]=?/i);
      }
    }
    expect(refused).toBeGreaterThan(500);
  });
});
