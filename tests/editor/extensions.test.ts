import { Editor, flattenExtensions, getSchema, type JSONContent } from "@tiptap/core";
import { DOMSerializer, Node } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { manuscriptExtensions } from "@/lib/editor/extensions";

const ID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const schema = getSchema(manuscriptExtensions());
const p = (text?: string): JSONContent => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

/** No DOM in Node, so the editor runs without a view. */
function open(content: JSONContent, caret?: number) {
  const editor = new Editor({ element: null, extensions: manuscriptExtensions(), content });
  if (caret !== undefined) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, caret)));
  return editor;
}
const shape = (editor: Editor) =>
  Array.from({ length: editor.state.doc.childCount }, (_, i) => editor.state.doc.child(i)).map((node) =>
    node.type.name === "paragraph" ? node.textContent : node.type.name,
  );

/** The spec ProseMirror turns into elements. */
const rendered = (type: string, attrs: Record<string, unknown>) =>
  JSON.stringify(DOMSerializer.nodesFromSchema(schema)[type](schema.nodes[type].create(attrs)));

describe("the manuscript schema", () => {
  it("has exactly the agreed nodes and marks", () => {
    expect(Object.keys(schema.nodes).sort()).toEqual(
      ["blockquote", "bulletList", "doc", "hardBreak", "heading", "image", "listItem", "orderedList", "paragraph", "sceneBreak", "text"],
    );
    expect(Object.keys(schema.marks).sort()).toEqual(["bold", "comment", "italic", "link", "strike", "underline"]);
  });

  it("round trips a chapter", () => {
    const chapter = doc(
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Arrival" }] },
      { type: "paragraph", attrs: { textAlign: "center" }, content: [
        { type: "text", text: "She ran", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "hardBreak" },
        { type: "text", text: "here", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
      ] },
      { type: "sceneBreak" },
      { type: "image", attrs: { assetId: ID, alt: "A harbour" } },
      { type: "bulletList", content: [{ type: "listItem", content: [p("One")] }] },
      { type: "blockquote", content: [p("Quoted")] },
    );
    const once = Node.fromJSON(schema, chapter);
    once.check();
    expect(Node.fromJSON(schema, once.toJSON()).eq(once)).toBe(true);
    expect(once.toJSON()).toMatchObject(chapter);
  });

  it("leaves undo to the shared document, and adds nothing to a chapter that is only opened", () => {
    const names = (ydoc?: Y.Doc) => flattenExtensions(manuscriptExtensions(ydoc)).map((e) => e.name);
    expect(names()).toContain("undoRedo");
    expect(names(new Y.Doc())).toContain("collaboration");
    expect(names(new Y.Doc())).not.toContain("undoRedo");
    expect(names(new Y.Doc())).not.toContain("trailingNode");
  });
});

describe("images", () => {
  it("are only ever loaded from this app", () => {
    expect(rendered("image", { assetId: ID, alt: "x" })).toContain(`"src":"/api/assets/${ID}"`);
    for (const assetId of ["https://evil.example/p.gif", `${ID}/../../x`, "", null])
      expect(rendered("image", { assetId })).not.toContain("src");
  });

  it("lose any address smuggled in through stored JSON", () => {
    const node = Node.fromJSON(schema, { type: "image", attrs: { assetId: ID, alt: "", src: "https://evil.example/p.gif" } });
    expect(JSON.stringify(node.toJSON())).not.toContain("evil");
  });

  it("are read from HTML only when they carry one of our ids", () => {
    const [rule, ...others] = schema.nodes.image.spec.parseDOM ?? [];
    expect(others).toEqual([]);
    const img = (attributes: Record<string, string>) =>
      rule.getAttrs?.({ getAttribute: (name: string) => attributes[name] ?? null, hasAttribute: (n: string) => n in attributes } as unknown as HTMLElement);
    expect(img({ "data-asset-id": "nope", src: "https://evil.example/p.gif" })).toBe(false);
    expect(img({ "data-asset-id": ID, alt: "x", src: "https://evil.example/p.gif" })).toEqual({ assetId: ID, alt: "x" });
  });
});

describe("links", () => {
  const html = (attrs: Record<string, unknown>) =>
    JSON.stringify(DOMSerializer.marksFromSchema(schema).link(schema.marks.link.create(attrs), true));
  it("always carry the protective rel and never a script address", () => {
    expect(html({ href: "https://example.com", rel: "opener" })).toContain('"rel":"noopener noreferrer nofollow"');
    expect(html({ href: "javascript:alert(1)" })).not.toContain("javascript");
  });
  it("cannot be set to an unsafe address", () => {
    const editor = open(doc(p("word")), 1);
    editor.commands.selectAll();
    expect(editor.commands.setLink({ href: "javascript:alert(1)" })).toBe(false);
    expect(editor.commands.setLink({ href: "ftp://example.com" })).toBe(false);
    expect(editor.commands.setLink({ href: "mailto:me@example.com" })).toBe(true);
  });
});

describe("scene breaks", () => {
  const enter = (editor: Editor) =>
    editor.extensionManager.plugins.some((plugin) =>
      plugin.props.handleKeyDown?.call(plugin, editor.view, { key: "Enter", keyCode: 13 } as KeyboardEvent));

  it("come from *** or ### alone on a line", () => {
    for (const mark of ["***", "###"]) {
      const editor = open(doc(p("Before"), p(mark)), 12);
      expect(enter(editor)).toBe(true);
      expect(shape(editor)).toEqual(["Before", "sceneBreak", ""]);
      expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    }
  });

  it("split a paragraph without losing a letter", () => {
    const editor = open(doc(p("Before after")), 8);
    editor.commands.insertSceneBreak();
    expect(shape(editor)).toEqual(["Before ", "sceneBreak", "after"]);
    expect(editor.state.selection.$from.parentOffset).toBe(0);
    expect(editor.state.selection.$from.parent.textContent).toBe("after");
  });

  it("keep selected text", () => {
    const editor = open(doc(p("Keep this")));
    editor.commands.selectAll();
    editor.commands.insertSceneBreak();
    expect(shape(editor)).toEqual(["Keep this", "sceneBreak", ""]);
  });

  it("go before a paragraph when the caret is at its start, and after one at its end", () => {
    const start = open(doc(p("One"), p("Two")), 6);
    start.commands.insertSceneBreak();
    expect(shape(start)).toEqual(["One", "sceneBreak", "Two"]);
    const end = open(doc(p("One"), p("Two")), 4);
    end.commands.insertSceneBreak();
    expect(shape(end)).toEqual(["One", "sceneBreak", "Two"]);
    expect(end.state.selection.$from.parent.textContent).toBe("Two");
  });

  it("go after the whole list when the caret is inside one", () => {
    const editor = open(doc({ type: "bulletList", content: [{ type: "listItem", content: [p("One")] }] }), 5);
    editor.commands.insertSceneBreak();
    expect(shape(editor)).toEqual(["bulletList", "sceneBreak", ""]);
  });

  it("read as * * * in plain text, like the server", () => {
    expect(open(doc(p("a"), { type: "sceneBreak" }, p("b"))).getText({ blockSeparator: "\n\n" })).toBe("a\n\n* * *\n\nb");
  });
});
