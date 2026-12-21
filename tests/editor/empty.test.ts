import { type Editor, getSchema } from "@tiptap/core";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { YJS_FIELD } from "@/lib/types";
import { emptyState, mergeUpdates } from "@/server/manuscript/yjs";
import { openLive, settle } from "./live";

const onlyParagraph = { type: "doc", content: [{ type: "paragraph" }] };

describe("an empty chapter", () => {
  it("is one empty paragraph for anyone who uses the schema", () => {
    const schema = getSchema(manuscriptExtensions());
    expect(schema.topNodeType.contentMatch.defaultType?.name).toBe("paragraph");
    expect(schema.topNodeType.createAndFill()?.toJSON()).toMatchObject(onlyParagraph);
  });

  it("is one empty paragraph when the shared document is empty, and takes text", async () => {
    const doc = new Y.Doc();
    const editor = openLive(doc);
    await settle();
    expect(editor.getJSON()).toMatchObject(onlyParagraph);
    editor.view.dispatch(editor.state.tr.insertText("Hi", 1));
    expect(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(YJS_FIELD))).toMatchObject({
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
    });
  });

  it("is still one empty paragraph after undoing the first words, and takes new ones", async () => {
    const doc = new Y.Doc();
    const editor = openLive(doc);
    await settle();
    editor.view.dispatch(editor.state.tr.insertText("Hello there", 1));
    editor.commands.undo();
    expect(editor.getJSON()).toMatchObject(onlyParagraph);
    expect(doc.getXmlFragment(YJS_FIELD)).toHaveLength(1);
    editor.view.dispatch(editor.state.tr.insertText("Again", 1));
    expect(editor.getText()).toBe("Again");
    editor.commands.undo();
    editor.commands.redo();
    expect(editor.getText()).toBe("Again");
  });

  /** Everything both have, however late it comes. */
  const meet = (a: Y.Doc, b: Y.Doc) => {
    const [fromA, fromB] = [Y.encodeStateAsUpdate(a), Y.encodeStateAsUpdate(b)];
    Y.applyUpdate(a, fromB);
    Y.applyUpdate(b, fromA);
  };
  const type = (editor: Editor, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, 1));

  it("stored without any block is the same one paragraph in every window, with what was typed in each", async () => {
    const [here, there] = [new Y.Doc(), new Y.Doc()];
    const [a, b] = [openLive(here), openLive(there)];
    await settle();
    meet(here, there);
    expect(a.getJSON()).toMatchObject(onlyParagraph);
    expect(here.getXmlFragment(YJS_FIELD)).toHaveLength(1);

    type(a, "Hello.");
    type(b, "World.");
    meet(here, there);
    expect(["Hello.World.", "World.Hello."]).toContain(a.getText());
    expect(b.getText()).toBe(a.getText());
    expect(b.state.doc.childCount).toBe(1);

    a.commands.undo();
    meet(here, there);
    expect([a.getText(), b.getText()]).toEqual(["World.", "World."]);
  });

  it("is the same paragraph as the one a new chapter gets on the server", async () => {
    const doc = new Y.Doc();
    openLive(doc);
    await settle();
    expect(Y.encodeStateAsUpdate(doc)).toEqual(emptyState());
    expect(mergeUpdates(emptyState(), Y.encodeStateAsUpdate(doc))).toEqual(emptyState());
  });

  it("never puts an empty line in front of text from a window that did not know of the paragraph", async () => {
    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText("Written offline.")]);
    doc.getXmlFragment(YJS_FIELD).insert(0, [paragraph]);
    Y.applyUpdate(doc, emptyState());
    const editor = openLive(doc);
    await settle();
    expect(editor.state.doc.firstChild?.textContent).toBe("Written offline.");
  });

  it("keeps a line to write on when the last block goes in two windows at once", async () => {
    const [here, there] = [new Y.Doc(), new Y.Doc()];
    const [a, b] = [openLive(here), openLive(there)];
    await settle();
    // a adds a paragraph, b removes the other one, and undo in a takes back its own.
    a.view.dispatch(a.state.tr.insert(2, a.schema.nodes.paragraph.create()));
    meet(here, there);
    b.view.dispatch(b.state.tr.delete(0, 2));
    meet(here, there);
    a.commands.undo();
    expect(a.getJSON()).toMatchObject(onlyParagraph);
    here.getXmlFragment(YJS_FIELD).delete(0, here.getXmlFragment(YJS_FIELD).length);
    there.getXmlFragment(YJS_FIELD).delete(0, there.getXmlFragment(YJS_FIELD).length);
    meet(here, there);
    expect(a.state.doc.childCount).toBe(1);
    expect(b.getJSON()).toEqual(a.getJSON());
    type(b, "Still here");
    meet(here, there);
    expect(a.getText()).toBe("Still here");
  });
});
