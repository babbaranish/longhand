import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { caretScroll } from "@/components/editor/caret-scroll";

const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } });

function open() {
  const plugin = caretScroll();
  let state = EditorState.create({ doc: schema.node("doc", null, [schema.node("paragraph", null, schema.text("The sea was calm."))]), plugins: [plugin] });
  const view = { get state() { return state; } } as EditorView;
  const { scrollMargin, scrollThreshold, handleScrollToSelection, handleDOMEvents } = plugin.props;
  const mouse = (type: "mousedown" | "mousemove", clientY = 880, buttons = 1) =>
    void handleDOMEvents![type]!.call(plugin, view, { buttons, clientY } as MouseEvent);
  /** Where a scroll would start, in px from the lower edge, or null when the page stays. */
  const zone = () => {
    if (handleScrollToSelection!.call(plugin, view)) return null;
    return { from: (scrollThreshold as { bottom: number }).bottom, to: (scrollMargin as { bottom: number }).bottom };
  };
  const select = (edit: (tr: Transaction) => Transaction = (tr) => tr) => {
    state = state.apply(edit(state.tr.setSelection(TextSelection.create(state.doc, 5))).scrollIntoView());
  };
  return { mouse, zone, select };
}
const byMouse = (tr: Transaction) => tr.setMeta("pointer", true);

describe("caretScroll", () => {
  beforeEach(() => vi.stubGlobal("window", { innerHeight: 900 }));

  it("keeps the caret clear of the lower part of the window while writing", () => {
    const page = open();
    page.select();
    expect(page.zone()).toEqual({ from: 270, to: 270 });
  });

  it("leaves the page where it is when the mouse goes down", () => {
    const page = open();
    page.mouse("mousedown");
    page.select(byMouse);
    expect(page.zone()).toBeNull();
  });

  it("scrolls at the very edge while the mouse selects", () => {
    const page = open();
    page.mouse("mousedown", 600);
    page.mouse("mousemove", 895);
    page.select(byMouse);
    expect(page.zone()!.from).toBeLessThan(12);
    page.mouse("mousemove", 100, 0);
    page.mouse("mousedown");
    page.select(byMouse);
    expect(page.zone()).toBeNull();
  });

  it("stays while the mouse selects along the lowest line", () => {
    const page = open();
    page.mouse("mousedown", 888);
    page.mouse("mousemove", 891);
    page.select(byMouse);
    expect(page.zone()).toBeNull();
  });

  it("goes back to writing after a click", () => {
    const page = open();
    page.mouse("mousedown");
    page.select(byMouse);
    page.select((tr) => tr.insertText("x"));
    expect(page.zone()).toEqual({ from: 270, to: 270 });
  });
});
