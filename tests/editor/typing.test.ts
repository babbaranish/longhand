import { Editor, type JSONContent } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { addImages, ImageUploads } from "@/lib/editor/images";

const ID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const p = (text?: string): JSONContent => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });

/** Runs without a page. Tiptap leaves the plugins out then, so they are put back. */
function open(...content: JSONContent[]) {
  const editor = new Editor({
    element: null,
    extensions: [...manuscriptExtensions(), ImageUploads],
    content: { type: "doc", content },
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  // An editor without a view calls itself destroyed.
  Object.defineProperty(editor, "isDestroyed", { value: false, configurable: true });
  return editor;
}

const select = (editor: Editor, at: number) =>
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));

/** What ProseMirror does with a key press: offer it to the plugins, then insert it. */
function type(editor: Editor, text: string) {
  for (const key of text) {
    const { from, to } = editor.state.selection;
    const insert = () => editor.state.tr.insertText(key, from, to);
    const taken = editor.state.plugins.some((plugin) =>
      plugin.props.handleTextInput?.call(plugin, editor.view, from, to, key, insert),
    );
    if (!taken) editor.view.dispatch(insert());
  }
}

const shape = (editor: Editor) =>
  Array.from({ length: editor.state.doc.childCount }, (_, i) => editor.state.doc.child(i)).map((node) =>
    node.type.name === "paragraph" ? node.textContent : node.type.name,
  );

describe("typing", () => {
  it("curls quotes in place, keeping the marks and the caret", () => {
    const editor = open({ type: "paragraph", content: [{ type: "text", text: "She said ", marks: [{ type: "italic" }] }] });
    select(editor, 10);
    type(editor, '"Go," then left--');
    expect(editor.getText()).toBe("She said “Go,” then left–");
    expect(editor.state.doc.firstChild?.childCount).toBe(1);
    expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1);
  });

  it("puts the typed key in first, so undo can bring it back on its own", () => {
    const editor = open(p("no-"));
    select(editor, 4);
    const steps: string[] = [];
    editor.on("transaction", ({ transaction }) => steps.push(`${transaction.doc.textContent} ${!!transaction.getMeta("inputRule")}`));
    type(editor, "-");
    expect(steps).toEqual(["no-- false", "no– true"]);
  });

  it("never types over a selected image or scene break", () => {
    const editor = open(p("a"), { type: "sceneBreak" }, p("b"));
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 3)));
    type(editor, "Hi");
    expect(shape(editor)).toEqual(["a", "sceneBreak", "Hi", "b"]);
  });
});

describe("addImages", () => {
  afterEach(() => vi.unstubAllGlobals());
  const photo = () => new File(["x"], "photo.png", { type: "image/png" });
  const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

  it("sends the file itself and puts the image where it was asked for, whatever was typed meanwhile", async () => {
    let finish = () => {};
    const fetched = vi.fn((...request: [string, RequestInit]) =>
      new Promise<Response>((resolve) => {
        void request;
        finish = () => void answer(200, { id: ID, url: "https://evil.example/x", width: 1, height: 1 }).then(resolve);
      }),
    );
    vi.stubGlobal("fetch", fetched);
    const editor = open(p("One"), p("Two"));
    select(editor, 2);
    const file = photo();
    const done = addImages(editor, [file], { projectId: "a b", onError: expect.unreachable });
    expect(shape(editor)).toEqual(["One", "Two"]);
    type(editor, "more");
    finish();
    await done;
    expect(shape(editor)).toEqual(["Omorene", "image", "Two"]);
    expect(editor.state.doc.child(1).attrs).toEqual({ assetId: ID, alt: "" });
    expect(editor.state.selection.$from.parent.textContent).toBe("Omorene");
    expect(fetched.mock.calls[0][0]).toBe("/api/assets?projectId=a%20b");
    expect(fetched.mock.calls[0][1].body).toBe(file);
  });

  it("leaves a line to write on after an image at the end, and selects the image when nothing else happened", async () => {
    vi.stubGlobal("fetch", () => answer(200, { id: ID }));
    const editor = open(p("One"));
    select(editor, 4);
    await addImages(editor, [photo()], { projectId: "p", onError: expect.unreachable });
    expect(shape(editor)).toEqual(["One", "image", ""]);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("says which images were not added when the chapter is closed or locked before they arrive", async () => {
    for (const leave of [
      (editor: Editor) => Object.defineProperty(editor, "isDestroyed", { value: true }),
      (editor: Editor) => editor.setEditable(false),
    ]) {
      const editor = open(p("One"));
      vi.stubGlobal("fetch", () => {
        leave(editor);
        return answer(200, { id: ID });
      });
      const onError = vi.fn();
      const files = [photo(), new File(["y"], "map.png", { type: "image/png" })];
      await addImages(editor, files, { projectId: "p", onError });
      expect(onError.mock.calls).toEqual([
        ["The chapter was closed or locked before these images were added: photo.png, map.png. Add them again."],
      ]);
      expect(shape(editor)).toEqual(["One"]);
    }
  });

  it("reports what the server says and changes nothing", async () => {
    vi.stubGlobal("fetch", () => answer(400, { error: { code: "invalid", message: "Use a PNG or JPEG image." } }));
    const editor = open(p("One"));
    const onError = vi.fn();
    await addImages(editor, [photo()], { projectId: "p", onError });
    expect(onError).toHaveBeenCalledWith("Use a PNG or JPEG image.");
    expect(shape(editor)).toEqual(["One"]);
  });
});

describe("making a live editor read-only and back", () => {
  it("keeps the caret and the undo history", () => {
    const editor = open(p("One"));
    select(editor, 4);
    type(editor, " more");
    const before = editor.state;
    editor.setEditable(false);
    expect(editor.isEditable).toBe(false);
    editor.setEditable(true);
    expect(editor.isEditable).toBe(true);
    expect(editor.state).toBe(before);
    expect(editor.state.selection.from).toBe(9);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getText()).toBe("One");
  });
});
