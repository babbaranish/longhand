import { createHarper } from "./harper";
import type { ParagraphFinding } from "./types";

export interface Question {
  id: number;
  text: string;
}
export type Answer = { id: number; findings: ParagraphFinding[] } | { failed: true };

const answer = (message: Answer) => self.postMessage(message);

let harper = createHarper();

self.onmessage = async ({ data: { id, text } }: MessageEvent<Question>) => {
  let check: Awaited<typeof harper>;
  try {
    check = await harper;
  } catch {
    answer({ failed: true });
    return;
  }
  try {
    answer({ id, findings: await check(text) });
  } catch {
    // One paragraph the engine cannot read should not end the checks. A crashed engine is not usable again.
    harper = createHarper();
    answer({ id, findings: [] });
  }
};
