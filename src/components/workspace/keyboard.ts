/** Browsers do not say that their keyboard is up, only how much is left of the screen. */
export interface Screen {
  /** what can be seen, without zoom */
  seen: number;
  /** the whole screen's two sides */
  sides: [number, number];
  sideways: boolean;
  /** a field or the text has the cursor */
  typing: boolean;
}

/** The browser's own bars leave about three quarters of the screen, a keyboard at most a little over half. */
export const keyboardIsUp = ({ seen, sides, sideways, typing }: Screen) =>
  typing && seen < 0.65 * (sideways ? Math.min(...sides) : Math.max(...sides));

const FIELD = 'input:not([type="checkbox"], [type="radio"], [type="file"]), textarea, [contenteditable="true"]';

/** Keeps `data-keyboard` on the element while a touch keyboard is up, and in `--keyboard` how much of the page it covers. */
export function watchKeyboard(element: HTMLElement): () => void {
  const view = window.visualViewport;
  if (!view || !window.matchMedia("(pointer: coarse)").matches) return () => {};
  const stopped = new AbortController();
  const look = () => {
    const zoomed = view.scale > 1.01;
    const covered = zoomed ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
    element.style.setProperty("--keyboard", `${Math.round(covered)}px`);
    element.toggleAttribute("data-keyboard", keyboardIsUp({
      seen: view.height * view.scale, sides: [screen.width, screen.height],
      sideways: screen.orientation?.type.startsWith("landscape") ?? false,
      typing: document.activeElement?.matches(FIELD) ?? false,
    }));
  };
  look();
  const { signal } = stopped;
  view.addEventListener("resize", look, { signal });
  view.addEventListener("scroll", look, { signal });
  document.addEventListener("focusin", look, { signal });
  document.addEventListener("focusout", look, { signal });
  return () => stopped.abort();
}
