import { Mark } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { isSafeLink } from "./paste";

/** Own mark rather than Tiptap's: it stores the address only, and never makes links while the writer types. */
export const Link = Mark.create({
  name: "link",
  priority: 1000,
  inclusive: false,
  keepOnSplit: false,

  addAttributes() {
    return { href: { default: null } };
  },

  parseHTML() {
    return [{ tag: "a[href]", getAttrs: (element) => (isSafeLink(element.getAttribute("href")) ? null : false) }];
  },

  renderHTML({ HTMLAttributes: { href } }) {
    return ["a", { ...(isSafeLink(href) && { href }), target: "_blank", rel: "noopener noreferrer nofollow" }, 0];
  },

  addCommands() {
    return {
      setLink:
        ({ href }) =>
        ({ commands }) =>
          isSafeLink(href) && commands.setMark(this.name, { href }),
      unsetLink:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },

  addProseMirrorPlugins() {
    const { editor, type } = this;
    return [
      new Plugin({
        props: {
          handleClick(view, pos, event) {
            if (!view.editable || event.button !== 0 || !(event.metaKey || event.ctrlKey)) return false;
            const $pos = view.state.doc.resolve(pos);
            const marks = [...($pos.nodeBefore?.marks ?? []), ...($pos.nodeAfter?.marks ?? [])];
            const href = marks.find((mark) => mark.type === type)?.attrs.href;
            if (!isSafeLink(href)) return false;
            window.open(href, "_blank", "noopener,noreferrer");
            return true;
          },
          // An address pasted over selected words links them.
          handlePaste(view, event) {
            const { selection } = view.state;
            const href = event.clipboardData?.getData("text/plain").trim();
            const inOneBlock = selection instanceof TextSelection && selection.$from.sameParent(selection.$to);
            return !selection.empty && inOneBlock && isSafeLink(href) && editor.commands.setLink({ href });
          },
        },
      }),
    ];
  },
});
