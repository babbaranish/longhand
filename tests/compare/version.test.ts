import { expect, it } from "vitest";
import { wordsOnly } from "@/components/drafts/VersionCompare";
import { compareDocs } from "@/lib/compare/diff";

it("reads a version's words as paragraphs, so that only changed ones differ", () => {
  const job = compareDocs(wordsOnly("One.\n\nThe lamp was lit.\nTwice."), wordsOnly("One.\n\nThe lamp was out.\nTwice.\n\nNew."));
  let step = job.next();
  while (!step.done) step = job.next();
  const { rows, changes } = step.value;
  expect(rows).toEqual([
    { left: 0, right: 0, words: null },
    { left: 1, right: 1, words: { left: [{ from: 13, to: 16 }], right: [{ from: 13, to: 16 }] } },
    { left: null, right: 2, words: null },
  ]);
  expect(changes.map(({ kind }) => kind)).toEqual(["changed", "added"]);
  expect(wordsOnly("").childCount).toBe(0);
});
