import { describe, expect, it } from "vitest";
import {
  clearAllCopies,
  copiesText,
  hasCopies,
  keepCopies,
  planRestore,
  readCopies,
  type CopyStorage,
} from "@/components/details/draft-copies";

/** A small in-memory stand-in for localStorage. */
function fakeStorage(): CopyStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    keys: () => [...data.keys()],
  };
}

const PROJECT = "11111111-1111-4111-8111-111111111111";

describe("keeping copies", () => {
  it("stores each field's text with the server value it was based on", () => {
    const storage = fakeStorage();
    const server: Record<string, unknown> = { title: "Old title" };
    const keep = keepCopies(storage, PROJECT, (name) => server[name]);
    keep.write("title", { title: "New title" });
    expect(readCopies(storage, PROJECT)).toEqual({ title: { patch: { title: "New title" }, base: "Old title" } });
    expect(hasCopies(storage)).toBe(true);
  });

  it("keeps text set aside while the same field is typed in and saved, until it is cleared itself", () => {
    const storage = fakeStorage();
    const keep = keepCopies(storage, PROJECT, () => "Old");
    keep.write("synopsis", { synopsis: "Unsent" });
    const aside = keep.setAside("synopsis");
    keep.write("synopsis", { synopsis: "Newer" });
    keep.clear("synopsis");
    // Also when the field is back at what the text was based on: the writer has been asked and decides.
    expect(planRestore(readCopies(storage, PROJECT), () => "Old").conflict).toEqual([{ name: aside, value: "Unsent" }]);
    expect(copiesText(storage)).toBe("Synopsis\nUnsent");
    keep.write("synopsis", { synopsis: "Second" });
    expect(keep.setAside("synopsis")).not.toBe(aside);
    expect(keep.setAside(aside)).toBe(aside);
    expect(copiesText(storage)).toBe("Synopsis\nUnsent\n\nSynopsis\nSecond");
  });

  it("removes a copy once it is cleared, and removes the key when none are left", () => {
    const storage = fakeStorage();
    const keep = keepCopies(storage, PROJECT, () => "");
    keep.write("title", { title: "A" });
    keep.write("subtitle", { subtitle: "B" });
    keep.clear("title");
    expect(Object.keys(readCopies(storage, PROJECT))).toEqual(["subtitle"]);
    keep.clear("subtitle");
    expect(storage.data.size).toBe(0);
  });
});

describe("restoring copies after a reload", () => {
  it("sends a copy when the server still has the value it was based on", () => {
    const plan = planRestore(
      { title: { patch: { title: "Mine" }, base: "Old" } },
      () => "Old",
    );
    expect(plan).toEqual({ drop: [], send: [{ name: "title", value: "Mine" }], conflict: [] });
  });

  it("drops a copy the server already matches", () => {
    const plan = planRestore(
      { title: { patch: { title: "Mine" }, base: "Old" } },
      () => "Mine",
    );
    expect(plan).toEqual({ drop: ["title"], send: [], conflict: [] });
  });

  it("offers a copy when the server changed to something else, and sends nothing", () => {
    const plan = planRestore(
      { title: { patch: { title: "Mine" }, base: "Old" } },
      () => "Changed elsewhere",
    );
    expect(plan).toEqual({ drop: [], send: [], conflict: [{ name: "title", value: "Mine" }] });
  });

  it("handles front matter fields by their own key", () => {
    const plan = planRestore(
      { "frontMatter.author": { patch: { frontMatter: { author: "Ann" } }, base: null } },
      () => null,
    );
    expect(plan.send).toEqual([{ name: "frontMatter.author", value: "Ann" }]);
  });

  it("round trips: a stored copy from an earlier session is sent only when nothing changed", () => {
    const storage = fakeStorage();
    keepCopies(storage, PROJECT, () => "Original").write("synopsis", { synopsis: "Typed offline" });
    const stored = readCopies(storage, PROJECT);
    expect(planRestore(stored, () => "Original").send).toEqual([{ name: "synopsis", value: "Typed offline" }]);
    expect(planRestore(stored, () => "Someone else's edit").conflict).toEqual([
      { name: "synopsis", value: "Typed offline" },
    ]);
  });
});

describe("copies for download and removal", () => {
  it("lists every unsent copy with a plain label", () => {
    const storage = fakeStorage();
    keepCopies(storage, PROJECT, () => "").write("frontMatter.copyright", { frontMatter: { copyright: "Copyright" } });
    keepCopies(storage, PROJECT, () => "").write("synopsis", { synopsis: "The end." });
    expect(copiesText(storage)).toBe("Copyright\nCopyright\n\nSynopsis\nThe end.");
  });

  it("removes detail copies and leaves other stored data alone", () => {
    const storage = fakeStorage();
    storage.setItem("longhand:preferences", "{}");
    keepCopies(storage, PROJECT, () => "").write("title", { title: "A" });
    clearAllCopies(storage);
    expect(hasCopies(storage)).toBe(false);
    expect(storage.getItem("longhand:preferences")).toBe("{}");
  });
});
