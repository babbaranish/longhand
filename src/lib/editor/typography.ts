import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { yUndoPluginKey } from "@tiptap/y-tiptap";

interface Change {
  from: number;
  to: number;
  insert: string;
}

const OPENS = /(?:^|[\s([{“‘])$/;
const DASH = /[—–-]$/;
const ENDS_WORD = /^[\s.,;:!?…)\]"—–-]$/;
// Words that lose their first letters. "'cause" and "'round" are left out: they may also start a quotation.
const ELISION = /(?:^|[\s([{“—–-])‘((?:[Tt]is|[Tt]was)(?:n’t)?|[Tt]were|[Tt]will|[Tt]would|[Tt]il|[Bb]out|[Nn]other|[Cc]ept|[Nn]eath|[Gg]ainst|[Ff]raid|em|\d\ds)$/;
// "summer of '69", but not "he said, '20 years'"
const YEAR = /\p{L} ‘(\d\d)$/u;

const isQuoteOpen = (text: string) => text.lastIndexOf("“") > text.lastIndexOf("”");
const isSingleOpen = (text: string) =>
  text.split("‘").length - 1 > (text.match(/’(?![\p{L}\p{N}])/gu)?.length ?? 0);

/**
 * What to change once `key` has been typed after `before` (the text of the paragraph up to the caret).
 * Offsets count from the start of `before`. Null when the key stands as typed.
 */
export function smartText(before: string, key: string): Change | null {
  const at = before.length;
  const typed = (insert: string, back = 0): Change => ({ from: at - back, to: at + 1, insert });

  if (key === "-") {
    if (before.endsWith("–")) return typed("—", 1);
    if (/(?:^|[^–-])-$/.test(before)) return typed("–", 1);
  }
  if (key === "." && /(?:^|[^.])\.\.$/.test(before)) return typed("…", 2);

  if (key === "'") {
    if (/(?:^|\s)‘[nN]$/.test(before)) return typed(`’${before.slice(-1)}’`, 2);
    if (before.endsWith("‘")) return typed("’");
    return typed(OPENS.test(before) || (DASH.test(before) && !isSingleOpen(before)) ? "‘" : "’");
  }

  const curled = key !== '"' ? key : OPENS.test(before) || (DASH.test(before) && !isQuoteOpen(before)) ? "“" : "”";
  const word = ENDS_WORD.test(key) ? (ELISION.exec(before) ?? YEAR.exec(before))?.[1] : undefined;
  if (word) return typed(`’${word}${curled}`, word.length + 1);
  return curled === key ? null : typed(curled);
}

/** Curly quotes, dashes and ellipses as you type. The key lands first, so one undo brings back what was typed. */
export const Typography = Extension.create({
  name: "typography",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, to, text) {
            const $from = view.state.doc.resolve(from);
            if (view.composing || text.length !== 1 || !$from.parent.isTextblock) return false;
            const change = smartText($from.parent.textBetween(0, $from.parentOffset, undefined, "\n"), text);
            if (!change) return false;
            const start = $from.start();
            view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
            // The inputRule mark makes the shared undo history start a new step.
            view.dispatch(
              view.state.tr.insertText(change.insert, start + change.from, start + change.to).setMeta("inputRule", true),
            );
            yUndoPluginKey.getState(view.state)?.undoManager.stopCapturing();
            return true;
          },
        },
      }),
    ];
  },
});
