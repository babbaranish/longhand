/** Pointer travel, in px, that counts as moving it. */
const SHAKE = 4;

/** Says when the room around the page should go quiet: while the writer types, until they pause or look up. */
export function createCalm(set: (calm: boolean) => void, pause = 4_000) {
  let calm = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rest: { x: number; y: number } | null = null;

  const change = (next: boolean) => {
    clearTimeout(timer);
    if (next) timer = setTimeout(() => change(false), pause);
    if (next === calm) return;
    calm = next;
    set(next);
  };
  return {
    typed: () => change(true),
    wake: () => change(false),
    /** Takes screen coordinates. Browsers also report a move when text scrolls under a pointer that is lying still. */
    moved(x: number, y: number) {
      if (rest && Math.hypot(x - rest.x, y - rest.y) < SHAKE) return;
      rest = { x, y };
      change(false);
    },
    stop: () => clearTimeout(timer),
  };
}
