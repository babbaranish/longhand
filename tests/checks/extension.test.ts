import { getSchema, type Editor } from "@tiptap/core";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { DecorationSet, EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptSuggestion,
  chooseFinding,
  closeCard,
  openCard,
  checksPlugin,
  checksState,
  ignoreOnce,
  showFinding,
  updateChecks,
  visibleFindings,
  type ChecksOptions,
} from "@/lib/checks/extension";

const engine = vi.hoisted(() => ({ asked: 0, fails: false }));
vi.mock("@/lib/checks/client", () => ({
  // Flags "teh" and "recieve", so these tests are about the editor and not the grammar engine.
  harperCheck: async (text: string) => {
    engine.asked++;
    if (engine.fails) throw new Error("no engine");
    return Array.from(text.matchAll(/\b(?:teh|recieve)\b/g), (m) => ({
      kind: "spelling", rule: "Spelling", start: m.index, end: m.index + m[0].length, excerpt: m[0], message: "-",
      suggestions: [m[0] === "teh" ? "the" : "receive"],
    }));
  },
}));

const schema = getSchema([StarterKit]);
type Inline = { text: string; bold?: true } | "break";

function paragraph(parts: Inline[]) {
  const content = parts.map((part) =>
    part === "break" ? schema.node("hardBreak") : schema.text(part.text, part.bold && [schema.mark("bold")]),
  );
  return schema.node("paragraph", null, content);
}

/** Enough of an editor to run the plugin without a page: a state, a dispatch and the plugin's own view. */
function open(paragraphs: (string | Inline[])[], options: Partial<ChecksOptions> = {}) {
  const doc = schema.node("doc", null, paragraphs.map((p) => paragraph(typeof p === "string" ? [{ text: p }] : p)));
  const plugin = checksPlugin({ panel: true, writing: false, cards: true, dictionary: [], ignoredRules: [], ...options });
  const view = {
    editable: true,
    scrolledTo: [] as string[],
    focused: false,
    focus: () => void (view.focused = true),
    hasFocus: () => view.focused,
    dom: { querySelector: (selector: string) => ({ scrollIntoView: () => void view.scrolledTo.push(selector) }) },
    state: EditorState.create({ doc, plugins: [plugin] }),
    dispatch(tr: Transaction) {
      const before = view.state;
      view.state = before.apply(tr);
      pluginView.update!(view as unknown as EditorView, before);
    },
  };
  const pluginView = plugin.spec.view!(view as unknown as EditorView);
  const editor = { view, isEditable: true, get state() { return view.state; } } as unknown as Editor;
  const drawn = () =>
    (plugin.props.decorations!.call(plugin, view.state) as DecorationSet)
      .find(undefined, undefined, (spec) => spec.finding)
      .map(({ from, to }) => view.state.doc.textBetween(from, to));
  /** Where the mouse goes down can differ from where it comes up, because the page may scroll under it. */
  const click = (position: number, pressed = true, released = pressed) => {
    const event = (on: boolean) => ({ target: { closest: () => (on ? {} : null) } }) as unknown as MouseEvent;
    plugin.props.handleDOMEvents!.mousedown!.call(plugin, view as unknown as EditorView, event(pressed));
    plugin.props.handleClick!.call(plugin, view as unknown as EditorView, position, event(released));
  };
  return {
    drawn,
    click,
    editor,
    view,
    close: () => pluginView.destroy!(),
    change: (edit: (tr: Transaction) => Transaction) => view.dispatch(edit(view.state.tr)),
    shown: () => visibleFindings(view.state).map(({ finding }) => finding.excerpt),
    first: () => visibleFindings(view.state)[0],
    text: () => view.state.doc.textBetween(0, view.state.doc.content.size, "\n"),
  };
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.useFakeTimers();
  engine.asked = 0;
  engine.fails = false;
});
afterEach(() => void vi.useRealTimers());

describe("checking", () => {
  it("places findings in the document, after line breaks and marks too", async () => {
    const page = open(["Rain.", [{ text: "I saw " }, "break", { text: "te" }, { text: "h", bold: true }, { text: " sea." }]]);
    await settle();
    const { from, to, finding } = page.first();
    expect(page.view.state.doc.textBetween(from, to)).toBe("teh");
    expect(finding.excerpt).toBe("teh");
    expect(checksState(page.editor)!.status).toBe("ready");
  });

  it("does nothing at all while switched off, and starts when switched on", async () => {
    const page = open(["I saw teh sea."], { panel: false });
    await settle(2000);
    expect(engine.asked).toBe(0);
    expect(checksState(page.editor)!.status).toBe("off");
    updateChecks(page.editor, { panel: true });
    await settle();
    expect(page.shown()).toEqual(["teh"]);
    updateChecks(page.editor, { panel: false });
    expect(page.shown()).toEqual([]);
  });

  it("waits for a pause in the typing", async () => {
    const page = open(["One more line."]);
    await settle();
    const asked = engine.asked;
    page.change((tr) => tr.insertText("I recieve it. ", 1));
    await settle(600);
    page.change((tr) => tr.insertText("So ", 1));
    await settle(600);
    expect(engine.asked).toBe(asked);
    await settle(150);
    expect(page.shown()).toEqual(["recieve"]);
  });

  it("applies new preferences without a new editor", async () => {
    const page = open(["I saw teh sea, and and teh sky."]);
    await settle();
    expect(page.shown()).toEqual(["teh", "and and", "teh"]);
    updateChecks(page.editor, { dictionary: ["teh"] });
    await settle();
    expect(page.shown()).toEqual(["and and"]);
    updateChecks(page.editor, { ignoredRules: ["RepeatedWord"] });
    await settle();
    expect(page.shown()).toEqual([]);
  });

  it("keeps its own checks when the engine does not load, and can try again", async () => {
    engine.fails = true;
    const page = open(["Try teh engine, and and wait."]);
    await settle();
    expect(checksState(page.editor)!.status).toBe("failed");
    expect(page.shown()).toEqual(["and and"]);
    const asked = engine.asked;
    page.change((tr) => tr.insertText("So ", 1));
    await settle(800);
    expect(engine.asked).toBe(asked);
    engine.fails = false;
    updateChecks(page.editor, { status: "checking" });
    await settle();
    expect(checksState(page.editor)!.status).toBe("ready");
    expect(page.shown()).toEqual(["teh", "and and"]);
  });

  it("never changes the document and stops when closed", async () => {
    const page = open(["I saw teh old sea."]);
    const { doc } = page.view.state;
    await settle();
    expect(page.view.state.doc).toBe(doc);
    page.change((tr) => tr.insertText("recieve ", 1));
    page.close();
    const asked = engine.asked;
    await settle(2000);
    expect(engine.asked).toBe(asked);
  });
});

describe("while the text changes", () => {
  it("moves findings along with the text around them", async () => {
    const page = open(["I saw teh sea."]);
    await settle();
    const { from } = page.first();
    page.change((tr) => tr.insertText("Yes. ", 1));
    expect(page.first().from).toBe(from + 5);
  });

  it.each([
    ["inside", (from: number) => [from + 1, "x"] as const],
    ["at its end", (from: number) => [from + 3, "m"] as const],
    ["at its end with a combining accent", (from: number) => [from + 3, "\u0301"] as const],
    ["at its start", (from: number) => [from, "s"] as const],
  ])("drops a finding as soon as its word is edited %s", async (_, place) => {
    const page = open(["I saw teh sea, teh sky."]);
    await settle();
    const [at, letter] = place(page.first().from);
    page.change((tr) => tr.insertText(letter, at));
    expect(page.shown()).toEqual(["teh"]);
    expect(page.first().from).toBeGreaterThan(at);
  });

  it("keeps findings when undo or syncing puts whole paragraphs back", async () => {
    const page = open(["Rain.", "I saw teh sea, recieve it.", "Then teh sky."]);
    await settle();
    const { doc } = page.view.state;
    const from = doc.child(0).nodeSize;
    const next = paragraph([{ text: "I saw teh grey sea, recieve it." }]);
    page.change((tr) => tr.replaceWith(from, from + doc.child(1).nodeSize, next).setMeta(ySyncPluginKey, { isChangeOrigin: true }));
    expect(page.shown()).toEqual(["teh", "recieve", "teh"]);
    for (const { from, to, finding } of visibleFindings(page.view.state)) {
      expect(page.view.state.doc.textBetween(from, to)).toBe(finding.excerpt);
    }
  });

  it("does not question the word being typed until the writer moves on", async () => {
    const page = open(["I saw a ship."]);
    await settle();
    page.change((tr) => {
      const typed = tr.insertText(" teh", 14);
      return typed.setSelection(TextSelection.create(typed.doc, 18));
    });
    await settle(800);
    expect(page.shown()).toEqual([]);
    page.change((tr) => tr.setSelection(TextSelection.create(tr.doc, 3)));
    expect(page.shown()).toEqual(["teh"]);
  });
});

describe("showing a finding", () => {
  const chosen = ({ view }: ReturnType<typeof open>) => {
    const { from, to } = view.state.selection;
    return view.state.doc.textBetween(from, to);
  };

  it("selects it, scrolls to it and puts the caret in the text", async () => {
    const page = open(["I saw teh sea."]);
    await settle();
    showFinding(page.editor, page.first().finding);
    expect(chosen(page)).toBe("teh");
    expect(checksState(page.editor)!.activeId).toBe(page.first().finding.id);
    expect(page.view.scrolledTo).toEqual([".check-active"]);
    expect(page.view.focused).toBe(true);
  });

  it("leaves the keyboard where it is when stepping", async () => {
    const page = open(["I saw teh sea."]);
    await settle();
    showFinding(page.editor, page.first().finding, { focus: false });
    expect(chosen(page)).toBe("teh");
    expect(page.view.focused).toBe(false);
  });

  it("stays on the same place when an identical one before it goes", async () => {
    const page = open(["So teh sea.", "So teh sea.", "So teh sea."]);
    await settle();
    const [first, second] = visibleFindings(page.view.state);
    showFinding(page.editor, second.finding);
    acceptSuggestion(page.editor, first.finding, "the");
    const at = page.first().from;
    await settle(800);
    expect(page.first().from).toBe(at);
    expect(page.first().finding.id).toBe(checksState(page.editor)!.activeId);
  });
});

describe("the finding at the caret", () => {
  const moveTo = (page: ReturnType<typeof open>, position: number) =>
    page.change((tr) => tr.setSelection(TextSelection.create(tr.doc, position)));
  const active = (page: ReturnType<typeof open>) =>
    page.view.state && visibleFindings(page.view.state).find(({ finding }) => finding.id === checksState(page.editor)!.activeId)?.finding.excerpt;

  it("is the active one, the way a clicked one is", async () => {
    const page = open(["I saw teh sea, and recieve it."]);
    await settle();
    moveTo(page, 8);
    expect(active(page)).toBe("teh");
    moveTo(page, 22);
    expect(active(page)).toBe("recieve");
    moveTo(page, 2);
    expect(checksState(page.editor)!.activeId).toBeNull();
  });

  it("does not change while typing", async () => {
    const page = open(["I saw teh sea."]);
    await settle();
    moveTo(page, 1);
    page.change((tr) => {
      const typed = tr.insertText("So ", 1);
      return typed.setSelection(TextSelection.create(typed.doc, 11));
    });
    await settle(800);
    expect(checksState(page.editor)!.activeId).toBeNull();
  });
});

describe("the number found", () => {
  it("is set when a check finishes, and does not follow the writer's typing", async () => {
    const page = open(["I saw teh sea."]);
    expect(checksState(page.editor)!.found).toBeNull();
    await settle();
    expect(checksState(page.editor)!.found).toBe(1);
    page.view.focused = true;
    page.change((tr) => tr.insertText("Then teh sky, by teh sea. ", 1));
    await settle(800);
    expect(page.shown()).toHaveLength(3);
    expect(checksState(page.editor)!.found).toBe(1);
  });

  it("follows answers given in the panel", async () => {
    const page = open(["Ah teh sea, ah teh sky."]);
    await settle();
    ignoreOnce(page.editor, page.first().finding);
    expect(checksState(page.editor)!.found).toBe(1);
    updateChecks(page.editor, { dictionary: ["teh"] });
    await settle();
    expect(checksState(page.editor)!.found).toBe(0);
  });
});

describe("underlining while writing, without the panel", () => {
  const WRITING = { panel: false, writing: true };
  const START = 1000;
  const LONG = `${"so and ".repeat(22)}so.`;

  it("starts only when the page is idle", async () => {
    const page = open(["I saw teh sea."], WRITING);
    await settle();
    expect(engine.asked).toBe(0);
    await settle(START);
    expect(page.drawn()).toEqual(["teh"]);
  });

  it("underlines slips and doubled words, and leaves style to the panel", async () => {
    const page = open(["The lantern lit teh the the sea. A lantern. " + LONG], WRITING);
    await settle(START);
    expect(page.drawn()).toEqual(["teh", "the the"]);
    expect(page.shown()).toEqual(["teh", "the the"]);
    updateChecks(page.editor, { panel: true });
    await settle();
    expect(page.drawn()).toHaveLength(4);
    updateChecks(page.editor, { panel: false });
    expect(page.drawn()).toEqual(["teh", "the the"]);
  });

  it("keeps its underlines while the panel opens and closes", async () => {
    const page = open(["Up teh hill."], WRITING);
    await settle(START);
    updateChecks(page.editor, { panel: true });
    expect(page.drawn()).toEqual(["teh"]);
    updateChecks(page.editor, { panel: false });
    expect(page.drawn()).toEqual(["teh"]);
    updateChecks(page.editor, { writing: false });
    expect(page.drawn()).toEqual([]);
  });

  it("underlines the word being typed once the writer rests", async () => {
    const page = open(["I saw a ship."], WRITING);
    await settle(START);
    page.change((tr) => {
      const typed = tr.insertText(" teh", 14);
      return typed.setSelection(TextSelection.create(typed.doc, 18));
    });
    await settle(800);
    expect(page.drawn()).toEqual([]);
    await settle(800);
    expect(page.drawn()).toEqual(["teh"]);
  });

  it("goes on underlining a word at the caret that gets a comment or a style", async () => {
    const page = open(["I saw teh sea."], WRITING);
    await settle(START);
    page.change((tr) => tr.setSelection(TextSelection.create(tr.doc, 10)));
    page.change((tr) => tr.addMark(7, 10, page.view.state.schema.marks.bold.create()));
    expect(page.drawn()).toEqual(["teh"]);
  });

  it("does not draw anything again when a check finds the same", async () => {
    const page = open(["Near teh sea.", "Far teh sea."], WRITING);
    await settle(START);
    const before = visibleFindings(page.view.state)[0].finding;
    page.change((tr) => tr.insertText(" More.", page.view.state.doc.content.size - 1));
    expect(page.drawn()).toEqual(["teh", "teh"]);
    await settle(800);
    expect(visibleFindings(page.view.state)[0].finding).toBe(before);
  });

  it("shows nothing when the engine cannot load, and tries again by itself after a while", async () => {
    engine.fails = true;
    const page = open(["Off teh coast the the boat."], WRITING);
    await settle(START);
    expect(page.drawn()).toEqual([]);
    engine.fails = false;
    page.change((tr) => tr.insertText("So ", 1));
    await settle(800);
    expect(page.drawn()).toEqual([]);
    await settle(60_000);
    page.change((tr) => tr.insertText("And ", 1));
    await settle(800);
    expect(page.drawn()).toEqual(["teh", "the the"]);
  });

  it("keeps what it has when the engine cannot start again", async () => {
    const page = open(["On teh quay."], WRITING);
    await settle(START);
    engine.fails = true;
    page.change((tr) => tr.insertText("Then ", 1));
    await settle(800);
    expect(page.drawn()).toEqual(["teh"]);
    updateChecks(page.editor, { panel: true });
    await settle();
    expect(checksState(page.editor)!.status).toBe("failed");
  });
});

describe("the card", () => {
  const start = async (options: Partial<ChecksOptions> = {}) => {
    const page = open(["I saw teh sea and teh sky."], { panel: false, writing: true, ...options });
    await settle(1000);
    return page;
  };
  const card = (page: Awaited<ReturnType<typeof start>>) => checksState(page.editor)!.card;
  const at = (page: Awaited<ReturnType<typeof start>>, position: number) =>
    page.change((tr) => tr.setSelection(TextSelection.create(tr.doc, position)));

  it("opens for a clicked word without taking the keyboard, and closes on a click elsewhere", async () => {
    const page = await start();
    page.click(8);
    expect(card(page)).toEqual({ id: page.first().finding.id, focus: false });
    page.click(2, false);
    expect(card(page)).toBeNull();
  });

  it("does not open for a click in the space after a word at the end of a line", async () => {
    const page = await start();
    page.click(10, false);
    expect(card(page)).toBeNull();
  });

  it("opens for the word that was pressed when the page scrolls under the mouse", async () => {
    const page = await start();
    page.click(8, true, false);
    expect(card(page)).not.toBeNull();
    page.click(10, false, true);
    expect(card(page)).toBeNull();
  });

  it("opens from the keyboard for the word the caret is in or touches, and says when there is none", async () => {
    const page = await start();
    at(page, 10);
    expect(openCard(page.editor)).toBe(true);
    expect(card(page)).toEqual({ id: page.first().finding.id, focus: true });
    at(page, 2);
    expect(card(page)).toBeNull();
    expect(openCard(page.editor)).toBe(false);
  });

  it("stays while the caret is in its word and closes when the writer types on", async () => {
    const page = await start();
    for (const [typed, position] of [["x", 9], [" ", 10]] as const) {
      at(page, position);
      page.click(8);
      expect(card(page)).not.toBeNull();
      page.change((tr) => tr.insertText(typed));
      expect(card(page)).toBeNull();
      page.change((tr) => tr.delete(position, position + 1));
      await settle(2000);
    }
  });

  it("stays open with the keyboard when the text changes elsewhere, as when another device syncs", async () => {
    const page = await start();
    at(page, 8);
    openCard(page.editor);
    const before = card(page);
    page.change((tr) => tr.insertText("Now ", 1));
    expect(card(page)).toBe(before);
    await settle(2000);
    expect(card(page)).toEqual(before);
  });

  it("keeps the keyboard when an identical word before it goes and its finding is counted again", async () => {
    const page = open(["I saw teh sea.", "I saw teh sea."], { panel: false, writing: true });
    await settle(1000);
    at(page, 25);
    openCard(page.editor);
    const before = card(page)!;
    page.change((tr) => tr.delete(7, 11));
    await settle(2000);
    expect(card(page)).toEqual({ id: page.first().finding.id, focus: true });
    expect(card(page)!.id).not.toBe(before.id);
  });

  it("scrolls to its word when the keyboard opens it", async () => {
    const page = await start();
    at(page, 8);
    openCard(page.editor);
    expect(page.view.scrolledTo).toEqual([".check-active"]);
  });

  it("does not open for a finding that is not underlined", async () => {
    engine.fails = true;
    const page = open(["I saw the the sea."], { panel: false, writing: true });
    await settle(1000);
    at(page, 9);
    expect(page.drawn()).toEqual([]);
    expect(openCard(page.editor)).toBe(false);
    expect(card(page)).toBeNull();
  });

  it("leaves clicks alone in focus mode, and with the panel open, which shows the finding itself", async () => {
    const quiet = await start({ cards: false });
    quiet.click(8);
    expect(card(quiet)).toBeNull();
    const listed = await start({ panel: true });
    listed.click(8);
    expect(card(listed)).toBeNull();
    expect(checksState(listed.editor)!.activeId).toBe(listed.first().finding.id);
  });

  it("does not colour words as the caret passes them", async () => {
    const page = await start();
    at(page, 8);
    expect(checksState(page.editor)!.activeId).toBeNull();
  });

  it("hands its finding to the panel", async () => {
    const page = await start();
    const { finding } = page.first();
    page.click(8);
    chooseFinding(page.editor, finding);
    updateChecks(page.editor, { panel: true });
    await settle();
    expect(card(page)).toBeNull();
    expect(checksState(page.editor)!.activeId).toBe(finding.id);
  });

  it("closes when asked, and tells whether it was open", async () => {
    const page = await start();
    page.click(8);
    expect(closeCard(page.editor)).toBe(true);
    expect(closeCard(page.editor)).toBe(false);
  });
});

describe("answering a finding", () => {
  it("replaces the word in one step and keeps its marks", async () => {
    const page = open([[{ text: "We " }, { text: "recieve", bold: true }, { text: " it." }]]);
    await settle();
    const { finding } = page.first();
    const dispatch = vi.spyOn(page.view, "dispatch");
    expect(acceptSuggestion(page.editor, finding, "receive")).toBe(true);
    const edits = dispatch.mock.calls.filter(([tr]) => tr.docChanged);
    expect(edits).toHaveLength(1);
    expect(edits[0][0].steps).toHaveLength(1);
    expect(page.view.state.doc.firstChild!.toString()).toBe('paragraph("We ", bold("receive"), " it.")');
    expect(page.shown()).toEqual([]);
  });

  it.each([
    ["a letter added at the front", "teh", "xteh", "xteh"],
    ["the first letter changed", "teh", "xeh", "xeh"],
    ["a letter taken out", "recieve", "reciev", "reciev"],
  ])("keeps marks with %s", async (_, word, suggestion, result) => {
    const page = open([[{ text: "We " }, { text: word, bold: true }, { text: " it." }]]);
    await settle();
    acceptSuggestion(page.editor, page.first().finding, suggestion);
    expect(page.view.state.doc.firstChild!.toString()).toBe(`paragraph("We ", bold("${result}"), " it.")`);
  });

  it("can take the words out", async () => {
    const page = open(["We recieve it."]);
    await settle();
    acceptSuggestion(page.editor, page.first().finding, "");
    expect(page.text()).toBe("We  it.");
  });

  it("refuses when the text has changed since", async () => {
    const page = open(["I saw teh sea."]);
    await settle();
    const { finding, from } = page.first();
    page.change((tr) => tr.insertText("m", from + 3));
    expect(acceptSuggestion(page.editor, finding, "the")).toBe(false);
    expect(page.text()).toBe("I saw tehm sea.");
  });

  it("ignores one finding and no other, also after the next check", async () => {
    const page = open(["I saw teh sea and teh sky."]);
    await settle();
    ignoreOnce(page.editor, page.first().finding);
    expect(page.shown()).toEqual(["teh"]);
    page.change((tr) => tr.insertText("Yes. ", 1));
    await settle(800);
    expect(page.shown()).toEqual(["teh"]);
  });

  it("keeps ignoring the same place when an identical one before it is corrected", async () => {
    const page = open(["Oh teh sea.", "Oh teh sea.", "Oh teh sea."]);
    await settle();
    const [first, second, third] = visibleFindings(page.view.state);
    ignoreOnce(page.editor, second.finding);
    acceptSuggestion(page.editor, first.finding, "the");
    await settle(800);
    expect(visibleFindings(page.view.state).map(({ from }) => from)).toEqual([third.from]);
  });

  it("still ignores it when the chapter is opened again", async () => {
    const page = open(["By teh sea.", "By teh sea."]);
    await settle();
    ignoreOnce(page.editor, page.first().finding);
    page.close();
    const again = open(["By teh sea.", "By teh sea."]);
    await settle();
    expect(visibleFindings(again.view.state).map(({ from }) => from)).toEqual([17]);
  });
});
