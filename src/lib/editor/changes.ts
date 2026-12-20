import type { Transaction } from "@tiptap/pm/state";
import { Mapping, StepMap } from "@tiptap/pm/transform";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

/** Yjs undo and syncing put whole paragraphs back, which would clear what is drawn on them. Only the real difference counts. */
export function changes(tr: Transaction): Mapping {
  if (!tr.getMeta(ySyncPluginKey)?.isChangeOrigin) return tr.mapping;
  const { before, doc } = tr;
  const start = before.content.findDiffStart(doc.content);
  const end = before.content.findDiffEnd(doc.content);
  if (start === null || !end) return new Mapping();
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  return new Mapping([new StepMap([start, end.a + overlap - start, end.b + overlap - start])]);
}
