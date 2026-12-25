import { describe, expect, it } from "vitest";
import * as z from "zod";
import { passkeyForm, setupForm } from "@/components/auth/schemas";
import { plainProblems } from "@/lib/plain-message";
import { draftCreate, entryCreate, goalCreate, goalUpdate, preferencesUpdate, projectCreate, projectUpdate } from "@/lib/validation";

describe("plain problems", () => {
  it("says nothing when all is right", () => {
    expect(plainProblems(projectCreate, { title: "The Orchard" })).toEqual({});
  });

  it("keeps our own messages, as sentences", () => {
    expect(plainProblems(draftCreate, { name: " " })).toEqual({ name: "Needs a name." });
    expect(plainProblems(goalCreate, { kind: "milestone" })).toEqual({ title: "Needs a name." });
    expect(plainProblems(passkeyForm, { name: "" })).toEqual({ name: "Give the passkey a name, for example MacBook." });
  });

  it("names the limit of text, lists and numbers", () => {
    expect(plainProblems(projectUpdate, { synopsis: "a".repeat(50_001) })).toEqual({ synopsis: "Use 50,000 characters or fewer." });
    expect(plainProblems(entryCreate, { kind: "note", projectId: null, tags: Array(31).fill("a") })).toEqual({ tags: "Use 30 or fewer." });
    expect(plainProblems(goalUpdate, { targetWords: 0 })).toEqual({ targetWords: "Use 1 or more." });
    expect(plainProblems(goalUpdate, { targetWords: 5_000_001 })).toEqual({ targetWords: "Use 5,000,000 or less." });
  });

  it("asks for the right kind of value", () => {
    expect(plainProblems(goalUpdate, { targetWords: 1.5, dueOn: "2026" })).toEqual({
      targetWords: "Use a whole number.", dueOn: "Choose a full date.",
    });
    expect(plainProblems(preferencesUpdate, { fontSize: Number.NaN, theme: "sepia" })).toEqual({
      fontSize: "Use a number.", theme: "Choose one from the list.",
    });
    expect(plainProblems(projectCreate, {})).toEqual({ title: "Fill this in." });
  });

  it("gives the first problem of each field, by its path", () => {
    expect(plainProblems(projectUpdate, { frontMatter: { author: "a".repeat(201) } })).toEqual({
      "frontMatter.author": "Use 200 characters or fewer.",
    });
    expect(plainProblems(z.object({ a: z.string().min(3).regex(/b/) }), { a: "x" })).toEqual({ a: "Needs at least 3 characters." });
  });

  it("asks for every field of the setup form", () => {
    expect(plainProblems(setupForm, { name: "", code: " ", password: "short" })).toEqual({
      name: "Needs a name.",
      code: "Paste the setup code here.",
      password: "Use at least 10 characters.",
    });
  });
});
