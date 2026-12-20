import { getSchema } from "@tiptap/core";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { YJS_FIELD } from "@/lib/types";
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
});
