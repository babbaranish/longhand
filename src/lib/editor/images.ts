import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { api } from "@/lib/api";
import type { Asset } from "@/lib/types";

const MAX_BYTES = 15 * 1024 * 1024;

const key = new PluginKey<DecorationSet>("imageUploads");
type Meta = { add: { id: object; pos: number } } | { remove: object };

function notice(): HTMLElement {
  const element = document.createElement("div");
  element.className = "image-uploading";
  element.textContent = "Adding image";
  return element;
}

/** Holds the place of an image on its way to the server. A decoration, so it is never saved. */
export const ImageUploads = Extension.create({
  name: "imageUploads",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const held = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(key) as Meta | undefined;
            if (!meta) return held;
            if ("remove" in meta) return held.remove(held.find(undefined, undefined, (spec) => spec.id === meta.remove));
            return held.add(tr.doc, [Decoration.widget(meta.add.pos, notice, { id: meta.add.id })]);
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

/** Between blocks: above an empty paragraph, so the writer can go on below the image, and otherwise after the block. */
export function imagePosition(doc: Node, pos: number): number {
  const $pos = doc.resolve(Math.min(pos, doc.content.size));
  if ($pos.depth === 0) return $pos.pos;
  return $pos.parent.content.size === 0 && $pos.depth === 1 ? $pos.before(1) : $pos.after(1);
}

export const imageFiles = (data: DataTransfer | null): File[] =>
  Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"));

/** Uploads each file and puts it in the text, at `pos` or at the caret. */
export async function addImages(
  editor: Editor,
  files: File[],
  { projectId, pos, onError }: { projectId: string; pos?: number; onError: (message: string) => void },
): Promise<void> {
  for (const [i, file] of files.entries()) {
    if (file.size > MAX_BYTES) {
      onError(`${file.name} is larger than 15 MB. Choose a smaller image.`);
      continue;
    }
    const id = {};
    const at = imagePosition(editor.state.doc, pos ?? editor.state.selection.to);
    editor.view.dispatch(editor.state.tr.setMeta(key, { add: { id, pos: at } } satisfies Meta));
    const before = editor.state;

    const asset = await api<Asset>(`/api/assets?projectId=${encodeURIComponent(projectId)}`, { body: file }).catch(
      (error: Error) => error,
    );
    if (editor.isDestroyed || !editor.isEditable) {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, { remove: id } satisfies Meta));
      const rest = files.slice(i).map(({ name }) => name);
      const [these, them] = rest.length === 1 ? ["this image was", "it"] : ["these images were", "them"];
      onError(`The chapter was closed or locked before ${these} added: ${rest.join(", ")}. Add ${them} again.`);
      return;
    }
    const { state } = editor;
    const place = key.getState(state)?.find(undefined, undefined, (spec) => spec.id === id)[0]?.from;
    const tr = state.tr.setMeta(key, { remove: id } satisfies Meta);
    if (asset instanceof Error) {
      editor.view.dispatch(tr);
      onError(asset.message);
      continue;
    }
    // Text arriving from another window can remove the placeholder. The image then goes to the caret.
    const target = place ?? imagePosition(state.doc, state.selection.to);
    tr.insert(target, state.schema.nodes.image.create({ assetId: asset.id }));
    const end = target + 1;
    if (end === tr.doc.content.size) tr.insert(end, state.schema.nodes.paragraph.create());
    // Selecting the image asks for its description, but never takes the caret from someone still writing.
    if (state.doc === before.doc && state.selection.eq(before.selection) && files.length === 1) {
      tr.setSelection(NodeSelection.create(tr.doc, target)).scrollIntoView();
    }
    editor.view.dispatch(tr.setMeta("inputRule", true));
  }
}
