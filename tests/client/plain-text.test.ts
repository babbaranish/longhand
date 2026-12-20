import { expect, it } from "vitest";
import * as Y from "yjs";
import { plainText } from "@/lib/manuscript/plain-text";
import { YJS_FIELD } from "@/lib/types";
import { toPlainText } from "@/server/manuscript/yjs";

const element = (name: string, ...children: (Y.XmlElement | Y.XmlText)[]) => {
  const made = new Y.XmlElement(name);
  made.insert(0, children);
  return made;
};

it("reads a chapter the way the server does", () => {
  const doc = new Y.Doc();
  const styled = new Y.XmlText();
  styled.insert(0, "plain ");
  styled.insert(6, "bold", { bold: {} });
  doc.getXmlFragment(YJS_FIELD).insert(0, [
    element("heading", new Y.XmlText("One")),
    element("paragraph", styled, element("hardBreak"), new Y.XmlText("next line")),
    element("paragraph"),
    element("sceneBreak"),
    element("bulletList", element("listItem", element("paragraph", new Y.XmlText("item")))),
  ]);
  expect(plainText(doc)).toBe("One\n\nplain bold\nnext line\n\n* * *\n\nitem");
  expect(plainText(doc)).toBe(toPlainText(Y.encodeStateAsUpdate(doc)));
});
