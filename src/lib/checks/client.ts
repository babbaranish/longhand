import type { ParagraphFinding } from "./types";
import type { Answer, Question } from "./worker";

interface Waiting {
  resolve(findings: ParagraphFinding[]): void;
  reject(error: Error): void;
}

let worker: Worker | null = null;
let lastId = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
/** The engine holds a few hundred MB, so it goes when nothing was asked for this long. The next check starts it again. */
const IDLE_MS = 60_000;
const waiting = new Map<number, Waiting>();

function start(): Worker {
  // Our own worker rather than Harper's WorkerLinter, which starts from a blob and loads the engine on the page as well.
  const started = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const fail = () => {
    started.terminate();
    worker = null;
    for (const { reject } of waiting.values()) reject(new Error("The writing checker did not load."));
    waiting.clear();
  };
  started.onmessage = ({ data }: MessageEvent<Answer>) => {
    if ("failed" in data) return fail();
    waiting.get(data.id)?.resolve(data.findings);
    waiting.delete(data.id);
    clearTimeout(idle);
    if (waiting.size > 0) return;
    idle = setTimeout(() => {
      started.terminate();
      if (worker === started) worker = null;
    }, IDLE_MS);
  };
  started.onerror = fail;
  return started;
}

/** Checks one paragraph off the page's thread. The first call loads the engine; a call after a failure tries again. */
export function harperCheck(text: string): Promise<ParagraphFinding[]> {
  clearTimeout(idle);
  worker ??= start();
  const question: Question = { id: ++lastId, text };
  return new Promise((resolve, reject) => {
    waiting.set(question.id, { resolve, reject });
    worker!.postMessage(question);
  });
}
