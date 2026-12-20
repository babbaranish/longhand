import { getSchema, type Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChecksPanel } from "@/components/panels/ChecksPanel";
import { ToastProvider } from "@/components/ui";
import { checksPlugin, type ChecksStatus } from "@/lib/checks/extension";
import { readability } from "@/lib/checks";
import type { Finding } from "@/lib/checks";
import { DEFAULT_PREFERENCES } from "@/lib/types";

const schema = getSchema([StarterKit]);
const TEXT = "She recieved the the letter.";
const finding = (kind: Finding["kind"], rule: string, excerpt: string, suggestions: string[]): Finding => {
  const start = TEXT.indexOf(excerpt);
  return { id: excerpt, kind, rule, start, end: start + excerpt.length, excerpt, message: `Why ${excerpt}.`, suggestions };
};
const FOUND = [finding("repetition", "RepeatedWord", "the the", ["the"]), finding("spelling", "Spelling", "recieved", ["received", ""])];

function render(status: ChecksStatus | "closed", found: Finding[] = [], activeId: string | null = null) {
  let editor: Editor | null = null;
  if (status !== "closed") {
    const doc = schema.node("doc", null, [schema.node("paragraph", null, [schema.text(TEXT)])]);
    const plugin = checksPlugin({ panel: true, writing: false, cards: true, dictionary: [], ignoredRules: [] });
    const marks = found.map((f) => Decoration.inline(f.start + 1, f.end + 1, {}, { finding: f, edges: "" }));
    let state = EditorState.create({ doc, plugins: [plugin] });
    state = state.apply(
      state.tr.setMeta(plugin.spec.key!, { status, activeId, found: found.length, marks: DecorationSet.create(doc, marks), readability: readability(TEXT) }),
    );
    editor = { state, isEditable: true, on() {}, off() {} } as unknown as Editor;
  }
  const html = renderToStaticMarkup(
    <ToastProvider>
      <ChecksPanel editor={editor} preferences={DEFAULT_PREFERENCES} onPreferences={() => {}} />
    </ToastProvider>,
  );
  return html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}

it("asks for a chapter when none is open", () => {
  expect(render("closed")).toContain("Open a chapter to check it.");
});

it("says when the checker is loading, has nothing to flag, or did not load", () => {
  expect(render("loading")).toContain("Loading the spelling and grammar checker.");
  expect(render("loading")).not.toContain("Nothing to flag");
  expect(render("ready")).toContain("Nothing to flag in this chapter.");
  expect(render("failed")).toContain("didn’t load");
  expect(render("failed")).toContain("|Try again|");
});

it("tells a screen reader how many findings there are, in one line that is always there", () => {
  expect(render("ready", FOUND)).toContain("|Checked. 2 findings in this chapter.|");
  expect(render("ready", FOUND.slice(0, 1))).toContain("|Checked. 1 finding in this chapter.|");
  expect(render("checking", FOUND)).not.toContain("Checked.");
});

it("opens with how the chapter reads, in one sentence", () => {
  expect(render("ready")).toMatch(/\|Very easy to read, with about 5 words in a sentence\.\|/);
});

it("lists findings in reading order with the reason, the suggestions and the choices that fit", () => {
  const text = render("ready", FOUND);
  expect(text.indexOf("Why recieved.")).toBeLessThan(text.indexOf("Why the the."));
  expect(text).toContain("|received|");
  expect(text).toContain("|Remove|");
  expect(text.match(/\|Ignore once\|/g)).toHaveLength(2);
  expect(text.match(/\|Turn off this rule\|/g)).toHaveLength(2);
  expect(text.match(/\|Add to dictionary\|/g)).toHaveLength(1);
  expect(text).toContain("|Repeated word|");
});

it("counts each kind, and never offers to accept everything", () => {
  const text = render("ready", FOUND);
  expect(text).toContain("|Spelling 1|");
  expect(text).toContain("|Repeated words 1|");
  expect(text).not.toContain("Long sentences");
  expect(text).not.toMatch(/all/i);
});

describe("the same unknown word in several places", () => {
  const name = (start: number, excerpt = "Maren"): Finding => ({
    id: `${excerpt} ${start}`, kind: "spelling", rule: "Spelling", start, end: start + 5, excerpt, message: "Why a name.", suggestions: ["Marin"],
  });
  const names = [name(0), name(6), name(12), name(18, "MAREN")];

  it("is one row with the number of places, and a step either way", () => {
    const text = render("ready", names);
    expect(text.match(/\|Maren\|/g)).toHaveLength(1);
    expect(text).toContain("|1 of 3 places|");
    expect(text.match(/\|Next place\|/g)).toHaveLength(1);
    expect(text.match(/\|Previous place\|/g)).toHaveLength(1);
    expect(text.match(/\|Marin\|/g)).toHaveLength(2);
  });

  it("keeps another case apart, and counts words rather than rows", () => {
    const text = render("ready", names);
    expect(text.match(/\|MAREN\|/g)).toHaveLength(1);
    expect(text).toContain("|Spelling 4|");
  });

  it("says which place is chosen in the text", () => {
    expect(render("ready", names, "Maren 12")).toContain("|3 of 3 places|");
  });

  it("leaves other kinds one row each", () => {
    const echo = (start: number): Finding => ({ ...name(start), kind: "repetition", rule: "NearbyRepeat", suggestions: [] });
    const text = render("ready", [echo(0), echo(6)]);
    expect(text.match(/\|Maren\|/g)).toHaveLength(2);
    expect(text).not.toContain("places");
  });
});
