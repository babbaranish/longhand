"use client";

import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { type Comparison, compareDocs, inSlices } from "@/lib/compare/diff";

/** A pause in typing, after which the drafts are compared again. */
const PAUSE = 450;
/** The text reaches a new editor a moment after the editor is there. */
const START = 30;
/** Comparing for longer than this, it settles for whole paragraphs. */
const LIMIT = 1_500;

/** What differs between the texts of two editors, kept up to date while the writer works in either. */
export function useComparison(left: Editor | null, right: Editor | null): Comparison | null {
  const [found, setFound] = useState<{ left: Editor; right: Editor; comparison: Comparison } | null>(null);

  useEffect(() => {
    if (!left || !right) return;
    let timer: ReturnType<typeof setTimeout>;
    let stop = () => {};
    const compare = () => {
      // Drawing now would break up a character that is still being composed.
      if (left.view.composing || right.view.composing) return plan(PAUSE);
      const end = performance.now() + LIMIT;
      const job = compareDocs(left.state.doc, right.state.doc, () => performance.now() > end);
      stop = inSlices(job, (comparison) => setFound({ left, right, comparison }));
    };
    const plan = (wait: number) => {
      stop();
      clearTimeout(timer);
      timer = setTimeout(compare, wait);
    };
    const changed = () => plan(PAUSE);
    left.on("update", changed);
    right.on("update", changed);
    plan(START);
    return () => {
      stop();
      clearTimeout(timer);
      left.off("update", changed);
      right.off("update", changed);
    };
  }, [left, right]);

  return found && found.left === left && found.right === right ? found.comparison : null;
}
