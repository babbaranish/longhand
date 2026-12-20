import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EntryForm, EntryReading, parseTags } from "@/components/entries/EntryBody";
import { EntryDraft } from "@/lib/entry-draft";
import type { Entry, TreeNode } from "@/lib/types";

const node = (id: string, kind: TreeNode["kind"], title: string): TreeNode => ({
  id, kind, title, projectId: "p1", parentId: null, section: "body", description: "", notes: "", status: null,
  position: 0, wordCount: 0, documentId: id, updatedAt: "",
});
const NODES = [node("n1", "chapter", "The Harbour"), node("n2", "plot", "The storm")];
const ines: Entry = {
  id: "c1", projectId: "p1", kind: "character", title: "Ines", body: "", tags: ["sea"], pinned: false, nodeIds: ["n1", "n2"],
  data: { role: "Keeper", strengths: "Patient", personality: "Calm" }, createdAt: "", updatedAt: "2026-12-20T00:00:00.000Z",
};
const words = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const read = (entry: Entry) => words(renderToStaticMarkup(<EntryReading entry={entry} nodes={NODES} onAdd={() => {}} />));
const inOrder = (text: string, parts: string[]) => {
  const at = parts.map((part) => text.indexOf(part));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe("reading an entry", () => {
  it("makes each linked chapter a way to open it", () => {
    const html = renderToStaticMarkup(<EntryReading entry={ines} nodes={NODES} onAdd={() => {}} onOpenNode={() => {}} />);
    expect(html).toMatch(/<li><button[^>]*>The Harbour<\/button><\/li>/);
  });

  it("shows the parts of a character that have something, in order, and names the others in one line", () => {
    const text = read(ines);
    inOrder(text, [
      "Basic information", "Keeper", "Personality", "Calm", "Character development", "Strengths", "Patient",
      "Additional details", "sea", "The Harbour", "Not written yet:", "Physical appearance", "Background", "Relationships",
    ]);
    expect(text).not.toContain("Weaknesses");
    expect(text).not.toContain("The storm");
  });

  it("leaves the line out of a finished character", () => {
    const data = { ...ines.data, appearance: "a", background: "b", relationships: "c" };
    expect(read({ ...ines, data })).not.toContain("Not written yet");
  });

  it("shows a note with its details", () => {
    const text = read({ ...ines, kind: "note", tags: ["tides"], body: "High water at six.", data: { category: "Research" } });
    inOrder(text, ["High water at six.", "Category", "Research", "Tags", "tides", "Linked chapters", "The Harbour", "Last modified", "2026"]);
  });
});

describe("editing an entry", () => {
  const never = () => new Promise<Entry>(() => {});
  const draft = new EntryDraft(ines.id, ines, { patch: never, storage: null, setTimer: () => 0, clearTimer: () => {} });
  const form = () =>
    renderToStaticMarkup(<EntryForm projectId="p1" state={draft.getState()} draft={draft} nodes={NODES} tags={["sea"]} categories={[]} />);

  it("has every field in the order of the finished page", () => {
    inOrder(words(form()), [
      "Name", "Basic information", "Age", "Role", "Physical appearance", "Personality", "Background", "Relationships",
      "Character development", "Goals, motivation and fears", "Strengths", "Weaknesses", "Development",
      "Additional details", "Notes", "Tags", "Linked chapters",
    ]);
  });

  it("puts the reason under the field and keeps the text", () => {
    const long = "x".repeat(120);
    draft.change("data", { ...ines.data, age: long });
    expect(form()).toContain("Age can hold 100 characters");
    expect(form()).toContain(long);
  });

  it("offers to remove a portrait, and shows the initial without one", () => {
    draft.change("data", { ...ines.data, portraitAssetId: "0b4ff1a4-6f0d-4f0e-9d27-0d3f4f7f5a11" });
    expect(form()).toContain("<img");
    expect(words(form())).toContain("|Remove portrait|");
    draft.change("data", { ...ines.data, portraitAssetId: null });
    expect(form()).not.toContain("<img");
    expect(words(form())).toMatch(/\|I\|Add portrait\|/);
    expect(words(form())).not.toContain("Remove portrait");
  });

  it("reads tags from text", () => expect(parseTags(" sea, ,tides, sea,")).toEqual(["sea", "tides"]));
});
