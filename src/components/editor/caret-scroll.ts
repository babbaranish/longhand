import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

const key = new PluginKey<boolean>("caretScroll");

/** The toolbar lies over the top of the page. At the bottom, only the very edge. */
const DRAG = { threshold: { top: 48, bottom: 8 }, margin: { top: 88, bottom: 40 } };

export const CaretScroll = Extension.create({
  name: "caretScroll",
  addProseMirrorPlugins: () => [caretScroll()],
});

/** Selecting along one line is not on its way to the edge, however unsteady the hand. */
const SAME_LINE = 8;

/**
 * Keeps the caret in a comfortable part of the window while writing. ProseMirror scrolls to mouse selections as well,
 * and then the page would move under the mouse between press and release, so a press stays where it is.
 */
export function caretScroll() {
  let byMouse = false;
  let pressedAt = 0;
  let dragging = false;
  // Read at each scroll, because the window changes size and a phone's keyboard covers half of it.
  const distance = (drag: { top: number; bottom: number }) => ({
    left: 0,
    right: 0,
    get top() {
      return byMouse ? drag.top : 96;
    },
    get bottom() {
      return byMouse ? drag.bottom : Math.round((window.visualViewport?.height ?? window.innerHeight) * 0.3);
    },
  });
  return new Plugin<boolean>({
    key,
    // Whether the last thing to ask for a scroll was the mouse.
    state: {
      init: () => false,
      apply: (tr, mouse) => (tr.scrolledIntoView ? tr.getMeta("pointer") === true : mouse),
    },
    props: {
      scrollThreshold: distance(DRAG.threshold),
      scrollMargin: distance(DRAG.margin),
      handleScrollToSelection(view) {
        byMouse = key.getState(view.state)!;
        return byMouse && !dragging;
      },
      handleDOMEvents: {
        mousedown(_view, event) {
          pressedAt = event.clientY;
          dragging = false;
        },
        mousemove(_view, event) {
          if (event.buttons === 1 && Math.abs(event.clientY - pressedAt) > SAME_LINE) dragging = true;
        },
      },
    },
  });
}
