import { Mark } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";

/**
 * Which comment the words belong to. It shows nothing by itself: only comments the chapter still has are drawn, so a
 * mark that came back with an old version, or outlived its comment, stays out of sight.
 */
export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",

  addAttributes() {
    return { id: { default: null } };
  },

  parseHTML() {
    return [{ tag: "span[data-comment]", getAttrs: (element) => ({ id: element.getAttribute("data-comment") }) }];
  },

  renderHTML({ HTMLAttributes: { id } }) {
    return ["span", { "data-comment": id }, 0];
  },
});

/** Puts a text in place of another. Comments on any of the old words stay, on all of the new ones. */
export function replaceCommented(tr: Transaction, from: number, to: number, replace: () => void): void {
  const marks = new Set<Parameters<Transaction["addMark"]>[2]>();
  tr.doc.nodesBetween(from, to, (node) => node.marks.forEach((mark) => mark.type.name === "comment" && marks.add(mark)));
  const steps = tr.steps.length;
  replace();
  const end = tr.mapping.slice(steps).map(to);
  for (const mark of marks) tr.addMark(from, end, mark);
}
