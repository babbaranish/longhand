import type { EditorView } from "@tiptap/pm/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typewriterScroll, typewriterScrollTop, visibleBand } from "@/components/editor/typewriter-scroll";

describe("typewriterScrollTop", () => {
  const band = { top: 0, bottom: 900 };

  it("puts the middle of the line 45% down the band", () => {
    expect(typewriterScrollTop({ top: 400, bottom: 430 }, band, 0)).toBe(10);
    expect(typewriterScrollTop({ top: 700, bottom: 730 }, band, 0)).toBe(310);
  });

  it("returns null when the line is already there, or moved by a pixel or two", () => {
    expect(typewriterScrollTop({ top: 390, bottom: 420 }, band, 0)).toBeNull();
    expect(typewriterScrollTop({ top: 392, bottom: 422 }, band, 0)).toBeNull();
    expect(typewriterScrollTop({ top: 393, bottom: 423 }, band, 0)).toBe(3);
  });

  it("does not scroll above the top of the page", () => {
    expect(typewriterScrollTop({ top: 80, bottom: 110 }, band, 0)).toBeNull();
    expect(typewriterScrollTop({ top: 80, bottom: 110 }, band, 40)).toBe(0);
  });

  it("counts from the top of the visible band, below the toolbar", () => {
    // The band starts at 88px and is 512px tall, so its 45% line is at 88 + 230.4 = 318.4px. The line's middle is at 315px.
    expect(typewriterScrollTop({ top: 300, bottom: 330 }, { top: 88, bottom: 600 }, 40)).toBeCloseTo(40 + 315 - 318.4, 5);
  });

  it("does nothing when the band has no height", () => {
    expect(typewriterScrollTop({ top: 700, bottom: 730 }, { top: 500, bottom: 500 }, 0)).toBeNull();
  });
});

describe("visibleBand", () => {
  it("cuts the box to the screen, so the keyboard shrinks the band", () => {
    expect(visibleBand({ top: 88, bottom: 1000 }, { top: 0, bottom: 600 })).toEqual({ top: 88, bottom: 600 });
    expect(visibleBand({ top: 88, bottom: 500 }, { top: 0, bottom: 600 })).toEqual({ top: 88, bottom: 500 });
  });
});

describe("typewriterScroll", () => {
  let frames: Array<() => void>;
  let scrollTop: number;
  let writes: number;
  let docY: number;
  let on: boolean;
  let composing: boolean;
  let view: EditorView;
  let update: (view: EditorView) => void;
  let handlers: {
    keydown(view: EditorView, event: object): boolean;
    beforeinput(view: EditorView, event: object): boolean;
  };

  const key = (name: string, extra: object = {}) =>
    handlers.keydown(view, { key: name, ctrlKey: false, metaKey: false, isComposing: false, ...extra });
  const input = (inputType: string, extra: object = {}) => handlers.beforeinput(view, { inputType, isComposing: false, ...extra });
  /** A change to the text, from wherever it came. */
  const change = () => update(view);
  const frame = () => frames.splice(0).forEach((run) => run());

  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    on = true;
    composing = false;
    docY = 700;
    scrollTop = 0;
    writes = 0;
    const scroller = {
      overflowY: "auto",
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0, bottom: 900 }),
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(value: number) {
        writes++;
        scrollTop = value;
      },
    };
    // The line moves up the screen as the page scrolls, as it does in a browser.
    view = {
      dom: { parentElement: scroller },
      get composing() {
        return composing;
      },
      state: { selection: { head: 1 } },
      coordsAtPos: () => ({ top: docY - scrollTop, bottom: docY - scrollTop + 30 }),
    } as unknown as EditorView;
    vi.stubGlobal("window", { innerHeight: 900, visualViewport: undefined });
    vi.stubGlobal("getComputedStyle", (el: { overflowY: string }) => ({ overflowY: el.overflowY }));
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const plugin = typewriterScroll(() => on);
    const ui = plugin.spec.view!(view) as { update(view: EditorView): void };
    update = ui.update.bind(ui);
    handlers = plugin.props.handleDOMEvents as unknown as typeof handlers;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("moves the line to the middle when the writer types", () => {
    key("a");
    change();
    frame();
    expect(scrollTop).toBe(310);
  });

  it("moves for Enter, Backspace, Delete and keyboard movement", () => {
    for (const name of ["Enter", "Backspace", "Delete", "ArrowDown", "ArrowLeft", "Home"]) {
      scrollTop = 0;
      key(name);
      change();
      frame();
      expect(scrollTop, name).toBe(310);
    }
  });

  it("moves for text typed on a phone keyboard", () => {
    input("insertText");
    change();
    frame();
    expect(scrollTop).toBe(310);
  });

  it("does not move for a remote change or a programmatic jump", () => {
    change();
    frame();
    expect(scrollTop).toBe(0);
    expect(frames).toHaveLength(0);
  });

  it("does not move for undo, shortcuts, pasting or a key that changes nothing", () => {
    key("z", { ctrlKey: true });
    key("s", { metaKey: true });
    key("Shift");
    key("Escape");
    input("insertFromPaste");
    input("historyUndo");
    change();
    frame();
    expect(scrollTop).toBe(0);
  });

  it("does not let a key that changed nothing move the page for a later remote change", () => {
    key("ArrowLeft");
    vi.runAllTimers();
    change();
    frame();
    expect(scrollTop).toBe(0);
  });

  it("does not move during an IME composition, neither its keys nor its updates", () => {
    key("a", { isComposing: true });
    input("insertText", { isComposing: true });
    composing = true;
    key("a");
    change();
    frame();
    expect(scrollTop).toBe(0);
    expect(frames).toHaveLength(0);
  });

  it("does nothing while the setting is off", () => {
    on = false;
    key("a");
    change();
    frame();
    expect(writes).toBe(0);
  });

  it("stays where the writer scrolled to, until they type again", () => {
    scrollTop = 1200;
    change();
    frame();
    expect(scrollTop).toBe(1200);
    key("b");
    change();
    frame();
    // The line is now 500px above the top of the window, so typing brings it back to the middle.
    expect(scrollTop).toBe(310);
  });

  it("asks for one frame however many changes land in it", () => {
    key("a");
    change();
    key("b");
    change();
    expect(frames).toHaveLength(1);
  });

  it("does not write when the line is already at the middle", () => {
    docY = 390;
    key("a");
    change();
    frame();
    expect(writes).toBe(0);
  });
});
