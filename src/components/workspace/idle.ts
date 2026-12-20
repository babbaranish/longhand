/**
 * Fetches code in quiet moments, one piece at a time, so that it is there when the connection is not.
 * A piece that fails is fetched when it is needed, as without this. Returns a function that stops it.
 */
export function loadWhenIdle(pieces: (() => Promise<unknown>)[]) {
  // Only Chromium can tell, and TypeScript does not know it.
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  let stopped = connection?.saveData === true;
  // Safari has no idle callback. A second apart leaves room for typing between two pieces.
  const quiet = () => new Promise<unknown>((done) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(done);
    else setTimeout(done, 1000);
  });
  void (async () => {
    for (const piece of pieces) {
      if (stopped) return;
      await quiet();
      if (!stopped) await piece().catch(() => {});
    }
  })();
  return () => {
    stopped = true;
  };
}
