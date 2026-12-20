import * as Y from "yjs";
import { YJS_FIELD, type TextStats } from "@/lib/types";
import { countWords } from "@/lib/words";
import { isSceneBreak, leafBlocks, leafText, OBJECT, type TextParent } from "./plain-text";

const NOTHING: TextStats = { words: 0, characters: 0, paragraphs: 0 };
const NOT_CHARACTERS = new RegExp(`[\\n${OBJECT}]`, "g");

/** Words are always the server's number: no word runs from one block into the next. */
export function countBlock(block: TextParent): TextStats {
  let { words, characters, paragraphs } = NOTHING;
  for (const leaf of leafBlocks(block)) {
    if (isSceneBreak(leaf)) continue;
    const text = leafText(leaf);
    const visible = text.replace(NOT_CHARACTERS, "");
    words += countWords(text);
    // By code point, so that an emoji is one character and not two.
    characters += [...visible].length;
    if (visible.trim() !== "") paragraphs++;
  }
  return { words, characters, paragraphs };
}

const same = (a: TextStats, b: TextStats) =>
  a.words === b.words && a.characters === b.characters && a.paragraphs === b.paragraphs;

/** Keeps one document's numbers. Only blocks that changed are counted again, and only when somebody asks. */
export class TextCounter {
  private readonly fragment: Y.XmlFragment;
  private counts = new Map<unknown, TextStats>();
  private changed = new Set<unknown>();
  /** Blocks were added, removed or replaced. */
  private moved = true;
  private total = NOTHING;

  constructor(doc: Y.Doc) {
    this.fragment = doc.getXmlFragment(YJS_FIELD);
    this.fragment.observeDeep(this.onChange);
  }

  /** The same object for as long as the numbers are the same. */
  get stats(): TextStats {
    if (!this.moved && this.changed.size === 0) return this.total;
    const next = this.moved ? this.countAll() : this.countChanged();
    this.moved = false;
    this.changed.clear();
    if (!same(next, this.total)) this.total = next;
    return this.total;
  }

  destroy() {
    this.fragment.unobserveDeep(this.onChange);
  }

  private onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const { target } of events) {
      let block: Y.AbstractType<unknown> | null = target;
      while (block && block !== (this.fragment as unknown) && block.parent !== (this.fragment as unknown)) block = block.parent;
      if (block === (this.fragment as unknown)) this.moved = true;
      else this.changed.add(block);
    }
  };

  private countAll(): TextStats {
    const counts = new Map<unknown, TextStats>();
    const sum = { ...NOTHING };
    for (const block of this.fragment.toArray()) {
      const known = this.changed.has(block) ? undefined : this.counts.get(block);
      const count = known ?? (block instanceof Y.XmlElement ? countBlock(block) : NOTHING);
      counts.set(block, count);
      sum.words += count.words;
      sum.characters += count.characters;
      sum.paragraphs += count.paragraphs;
    }
    this.counts = counts;
    return sum;
  }

  private countChanged(): TextStats {
    const sum = { ...this.total };
    for (const block of this.changed) {
      const before = this.counts.get(block) ?? NOTHING;
      const count = block instanceof Y.XmlElement ? countBlock(block) : NOTHING;
      this.counts.set(block, count);
      sum.words += count.words - before.words;
      sum.characters += count.characters - before.characters;
      sum.paragraphs += count.paragraphs - before.paragraphs;
    }
    return sum;
  }
}
