import { Extension, type Editor } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

type Span = { top: number; bottom: number };

/** The line being written sits this far down the visible part of the window. */
export const LINE_AT = 0.45;
/** A move of a pixel or two is not worth a scroll. */
const STILL = 2;
/** ms a key may take to move the caret */
const WAIT = 100;
/** Keys that move the caret or change the text. Mouse, touch and drag are left out on purpose. */
const KEYS = new Set(["Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
const INPUTS = new Set(["insertText", "insertParagraph", "insertLineBreak", "deleteContentBackward", "deleteContentForward"]);

/** The scrollTop that puts the middle of the line at LINE_AT of the band, or null when it is there already. */
export function typewriterScrollTop(line: Span, band: Span, scrollTop: number): number | null {
  if (band.bottom <= band.top) return null;
  const wanted = Math.max(0, scrollTop + (line.top + line.bottom) / 2 - (band.top + (band.bottom - band.top) * LINE_AT));
  return Math.abs(wanted - scrollTop) > STILL ? wanted : null;
}

/** The part of a box that is on the screen. With the on-screen keyboard open, the screen is the visual viewport. */
export function visibleBand(box: Span, screen: Span): Span {
  return { top: Math.max(box.top, screen.top), bottom: Math.min(box.bottom, screen.bottom) };
}

declare module "@tiptap/core" {
  interface Storage {
    typewriterScroll: { on: boolean };
  }
}

/** Writing moves the text under the caret, and the caret stays where it is. Only the writer's own typing does this. */
export const TypewriterScroll = Extension.create({
  name: "typewriterScroll",
  // The setting is written here by the editor, so turning it on or off does not start the editor again.
  addStorage: () => ({ on: false }),
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [typewriterScroll(() => storage.on)];
  },
});

export function setTypewriterScroll(editor: Editor, on: boolean) {
  editor.storage.typewriterScroll.on = on;
}

/**
 * Typing, Enter, Backspace and keyboard movement arm the next change to the text. A mouse, a remote change, a search
 * jump or a restored place does not, so the page stays where the writer left it. Scrolling is done once per frame.
 */
export function typewriterScroll(enabled: () => boolean) {
  let typing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const scrollerOf = (dom: HTMLElement): HTMLElement | null => {
    for (let el = dom.parentElement; el; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return null;
  };
  const screen = (): Span => {
    const viewport = window.visualViewport;
    return viewport ? { top: viewport.offsetTop, bottom: viewport.offsetTop + viewport.height } : { top: 0, bottom: window.innerHeight };
  };
  const move = (view: EditorView) => {
    frame = 0;
    const el = scrollerOf(view.dom as HTMLElement);
    if (!el || !enabled() || view.composing) return;
    const line = view.coordsAtPos(view.state.selection.head);
    const next = typewriterScrollTop(line, visibleBand(el.getBoundingClientRect(), screen()), el.scrollTop);
    if (next !== null) el.scrollTop = next;
  };
  const disarm = () => {
    clearTimeout(timer);
    typing = false;
  };
  const arm = () => {
    if (!enabled()) return;
    typing = true;
    // The browser moves the caret for an arrow key itself, and tells the editor a moment later. A key that changes
    // nothing (Left at the start) must not stay armed.
    clearTimeout(timer);
    timer = setTimeout(disarm, WAIT);
  };
  return new Plugin({
    view: () => ({
      update(view) {
        if (!typing) return;
        disarm();
        if (!frame && enabled() && !view.composing) frame = requestAnimationFrame(() => move(view));
      },
      destroy() {
        disarm();
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      },
    }),
    props: {
      handleDOMEvents: {
        keydown(_view, event) {
          if (!event.isComposing && (event.key.length === 1 ? !event.ctrlKey && !event.metaKey : KEYS.has(event.key))) arm();
          return false;
        },
        mousedown() {
          disarm();
          return false;
        },
        beforeinput(_view, event) {
          if (!event.isComposing && INPUTS.has(event.inputType)) arm();
          return false;
        },
      },
    },
  });
}
