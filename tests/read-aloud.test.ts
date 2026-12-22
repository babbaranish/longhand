import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAloudKey } from "@/components/editor/read-aloud-highlight";
import { manuscriptExtensions } from "@/lib/editor/extensions";
import { pickVoice, ReadAloud, type ReadAloudDeps } from "@/lib/read-aloud/reader";
import { sentenceAfter, sentenceBefore, speechText } from "@/lib/read-aloud/sentences";

type Utterance = { text: string; voice: SpeechSynthesisVoice | null; rate: number; onend: (() => void) | null; onerror: (() => void) | null };

const voice = (uri: string, lang = "en-GB", localService = true) =>
  ({ voiceURI: uri, name: uri, lang, localService, default: false }) as SpeechSynthesisVoice;
const LOCAL = voice("local-en");
const REMOTE = voice("online-en", "en-GB", false);

class FakeSpeech {
  voices: SpeechSynthesisVoice[] = [];
  spoken: Utterance[] = [];
  cancels = 0;
  private listeners = new Set<() => void>();
  getVoices = () => this.voices;
  speak = (utterance: unknown) => this.spoken.push(utterance as Utterance);
  cancel = () => {
    this.cancels++;
  };
  addEventListener = (_type: string, listener: () => void) => this.listeners.add(listener);
  removeEventListener = (_type: string, listener: () => void) => this.listeners.delete(listener);
  emitVoicesChanged() {
    for (const listener of this.listeners) listener();
  }
  get last(): Utterance {
    return this.spoken.at(-1)!;
  }
}

const paragraph = (...content: object[]) => ({ type: "paragraph", content });
const text = (value: string, marks?: object[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const doc = (...blocks: object[]) => ({ type: "doc", content: blocks });

function open(content: object) {
  const editor = new Editor({ element: null, extensions: manuscriptExtensions(), content });
  // Without an element Tiptap leaves the plugins out, as in the other editor tests.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  return editor;
}

function setup(content: object, { voices = [LOCAL], lang = "en", reveal = vi.fn() } = {}) {
  const editor = open(content);
  const speech = new FakeSpeech();
  speech.voices = voices;
  const reader = new ReadAloud(editor, {
    speech: speech as unknown as ReadAloudDeps["speech"],
    makeUtterance: (value) => ({ text: value, voice: null, rate: 1, onend: null, onerror: null }) as Utterance as unknown as SpeechSynthesisUtterance,
    lang,
    reveal,
  });
  const disconnect = reader.connect();
  return { editor, speech, reader, disconnect, reveal };
}

const sentencesOf = (editor: Editor) => {
  const found: string[] = [];
  let sentence = sentenceAfter(editor.state.doc, 0);
  while (sentence) {
    found.push(speechText(editor.state.doc, sentence));
    sentence = sentenceAfter(editor.state.doc, sentence.to);
  }
  return found;
};

const highlighted = (editor: Editor) =>
  readAloudKey.getState(editor.state)?.find().map(({ from, to }) => editor.state.doc.textBetween(from, to)) ?? [];

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sentences", () => {
  it("splits at sentence ends, and the positions give back the same text", () => {
    const editor = open(doc(paragraph(text("The sea was calm. Gulls cried over the harbour! Mr. Lee waved."))));
    expect(sentencesOf(editor)).toEqual(["The sea was calm.", "Gulls cried over the harbour!", "Mr. Lee waved."]);
  });

  it("skips empty paragraphs and images, and keeps a sentence whole across a hard break and a mark", () => {
    const editor = open(
      doc(
        paragraph(),
        paragraph(text("One line"), { type: "hardBreak" }, text("continues.")),
        { type: "image", attrs: { src: "https://example.com/a.png" } },
        paragraph(text("She said "), text("never", [{ type: "bold" }]), text(" to it.")),
      ),
    );
    expect(sentencesOf(editor)).toEqual(["One line continues.", "She said never to it."]);
  });

  it("cuts a sentence longer than Chrome can speak at its commas", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(", ") + ".";
    const editor = open(doc(paragraph(text(long))));
    const parts = sentencesOf(editor);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 200)).toBe(true);
    expect(parts.join(" ")).toBe(long);
  });

  it("finds the sentence before a position", () => {
    const editor = open(doc(paragraph(text("First one. Second one.")), paragraph(text("Third."))));
    const third = sentenceAfter(editor.state.doc, editor.state.doc.content.size - 2)!;
    const second = sentenceBefore(editor.state.doc, third.from)!;
    expect(editor.state.doc.textBetween(second.from, second.to)).toBe("Second one.");
  });
});

describe("voices", () => {
  it("uses only local voices, and nothing is spoken without one", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("Hello there."))), { voices: [REMOTE] });
    editor.commands.setTextSelection(1);
    reader.start();
    expect(speech.spoken).toEqual([]);
    expect(reader.getSnapshot()).toMatchObject({ supported: false, state: "idle", voices: [], voice: null });
  });

  it("offers only local voices and sets the voice on every utterance", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("Hello there."))), { voices: [REMOTE, LOCAL] });
    expect(reader.getSnapshot().voices).toEqual([LOCAL]);
    editor.commands.setTextSelection(1);
    reader.start();
    expect(speech.last.voice).toBe(LOCAL);
    expect(speech.last.text).toBe("Hello there.");
  });

  it("waits for voices that load late", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("Late voices."))), { voices: [] });
    expect(reader.getSnapshot().supported).toBe(false);
    speech.voices = [LOCAL];
    speech.emitVoicesChanged();
    expect(reader.getSnapshot().supported).toBe(true);
    editor.commands.setTextSelection(1);
    reader.start();
    expect(speech.last.text).toBe("Late voices.");
  });

  it("falls back from a saved voice that is gone to a local one in the page language", () => {
    store.set("longhand:read-aloud-voice", "gone");
    const french = voice("local-fr", "fr-FR");
    expect(pickVoice([LOCAL, french], "gone", "fr")).toBe(french);
    expect(pickVoice([LOCAL, french], "local-en", "fr")).toBe(LOCAL);
    expect(pickVoice([LOCAL], "gone", "fr")).toBe(LOCAL);
    expect(pickVoice([], "gone", "fr")).toBeNull();
    const { reader } = setup(doc(paragraph(text("Bonjour."))), { voices: [LOCAL, french], lang: "fr" });
    expect(reader.getSnapshot().voice).toBe("local-fr");
  });
});

describe("reading", () => {
  it("speaks one sentence at a time from the cursor, and moves on when each one ends", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("First one. Second one. Third one."))));
    const unregister = vi.spyOn(editor, "unregisterPlugin");
    editor.commands.setTextSelection(editor.state.doc.textContent.indexOf("Second") + 1);
    reader.start();
    expect(speech.last.text).toBe("Second one.");
    speech.last.onend!();
    expect(speech.last.text).toBe("Third one.");
    expect(speech.spoken).toHaveLength(2);
    speech.last.onend!();
    expect(reader.getSnapshot().state).toBe("idle");
    expect(unregister).toHaveBeenCalledWith(readAloudKey);
  });

  it("highlights exactly the sentence being read, and reveals it", () => {
    const { editor, speech, reader, reveal } = setup(doc(paragraph(text("First one. Second one."))));
    editor.commands.setTextSelection(1);
    reader.start();
    expect(highlighted(editor)).toEqual(["First one."]);
    expect(reveal).toHaveBeenCalledWith(expect.anything(), 1);
    speech.last.onend!();
    expect(highlighted(editor)).toEqual(["Second one."]);
  });

  it("starts only from a sentence that is still there", () => {
    const { editor, reader, speech } = setup(doc(paragraph(text("Only."))));
    reader.start();
    expect(speech.spoken).toHaveLength(1);
    reader.stop();
    editor.view.dispatch(editor.state.tr.delete(1, editor.state.doc.content.size - 1));
    reader.start();
    expect(speech.spoken).toHaveLength(1);
  });

  it("reads the current text of the next sentence after an edit ahead of the reader", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("First one. Second one."))));
    editor.commands.setTextSelection(1);
    reader.start();
    const second = editor.state.doc.textContent.indexOf("Second") + 1;
    editor.view.dispatch(editor.state.tr.insertText("Edited ", second));
    speech.last.onend!();
    expect(speech.last.text).toBe("Edited Second one.");
  });

  it("keeps the highlight on its sentence when the text before it is edited", () => {
    const { editor, reader } = setup(doc(paragraph(text("First one. Second one."))));
    editor.commands.setTextSelection(editor.state.doc.textContent.indexOf("Second") + 1);
    reader.start();
    editor.view.dispatch(editor.state.tr.insertText("Very ", 1));
    expect(highlighted(editor)).toEqual(["Second one."]);
  });

  it("does not change the document, the selection or the undo history", () => {
    const { editor, reader, speech } = setup(doc(paragraph(text("First one. Second one."))));
    editor.commands.setTextSelection(3);
    const before = { doc: editor.state.doc, selection: editor.state.selection };
    reader.start();
    speech.last.onend!();
    reader.pause();
    reader.resume();
    reader.stop();
    expect(editor.state.doc.eq(before.doc)).toBe(true);
    expect(editor.state.selection.eq(before.selection)).toBe(true);
    expect(editor.can().undo()).toBe(false);
  });

  it("skips forward and back by a sentence while reading", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("One. Two. Three."))));
    editor.commands.setTextSelection(1);
    reader.start();
    reader.skip(1);
    expect(speech.last.text).toBe("Two.");
    reader.skip(1);
    expect(speech.last.text).toBe("Three.");
    reader.skip(-1);
    expect(speech.last.text).toBe("Two.");
    expect(highlighted(editor)).toEqual(["Two."]);
    reader.skip(-1);
    reader.skip(-1);
    expect(speech.last.text).toBe("One.");
  });

  it("ignores the events of a cancelled speech", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("One. Two."))));
    editor.commands.setTextSelection(1);
    reader.start();
    const old = speech.last;
    reader.pause();
    expect(reader.getSnapshot().state).toBe("paused");
    old.onend!();
    old.onerror!();
    expect(speech.spoken).toHaveLength(1);
    reader.resume();
    expect(speech.last.text).toBe("One.");
    expect(speech.spoken).toHaveLength(2);
  });

  it("stops when the speech fails", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("One. Two."))));
    editor.commands.setTextSelection(1);
    reader.start();
    const unregister = vi.spyOn(editor, "unregisterPlugin");
    speech.last.onerror!();
    expect(reader.getSnapshot().state).toBe("idle");
    expect(unregister).toHaveBeenCalledWith(readAloudKey);
  });

  it("restarts the current sentence with a new voice or speed", () => {
    const other = voice("local-2");
    const { editor, speech, reader } = setup(doc(paragraph(text("One. Two."))), { voices: [LOCAL, other] });
    editor.commands.setTextSelection(1);
    reader.start();
    reader.setVoice("local-2");
    expect(speech.last).toMatchObject({ text: "One.", voice: other });
    reader.setRate(1.3);
    expect(speech.last).toMatchObject({ text: "One.", rate: 1.3 });
    expect(store.get("longhand:read-aloud-rate")).toBe("1.3");
    expect(store.get("longhand:read-aloud-voice")).toBe("local-2");
  });

  it("keeps the speed between 0.7 and 1.6", () => {
    const { reader } = setup(doc(paragraph(text("One."))));
    reader.setRate(3);
    expect(reader.getSnapshot().rate).toBe(1.6);
    reader.setRate(0.1);
    expect(reader.getSnapshot().rate).toBe(0.7);
    reader.setRate(Number.NaN);
    expect(reader.getSnapshot().rate).toBe(0.7);
  });

  it("works without storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    const { editor, speech, reader } = setup(doc(paragraph(text("One."))));
    reader.setRate(1.2);
    editor.commands.setTextSelection(1);
    reader.start();
    expect(speech.last.text).toBe("One.");
    expect(reader.getSnapshot().rate).toBe(1.2);
  });
});

describe("stopping", () => {
  it("stop cancels the speech and removes the highlight", () => {
    const { editor, speech, reader } = setup(doc(paragraph(text("One. Two."))));
    const register = vi.spyOn(editor, "registerPlugin");
    const unregister = vi.spyOn(editor, "unregisterPlugin");
    editor.commands.setTextSelection(1);
    reader.start();
    expect(register).toHaveBeenCalledTimes(1);
    const cancels = speech.cancels;
    reader.stop();
    expect(speech.cancels).toBeGreaterThan(cancels);
    expect(reader.getSnapshot().state).toBe("idle");
    expect(unregister).toHaveBeenCalledWith(readAloudKey);
  });

  it("disconnecting stops, as on unmount or an editor change", () => {
    const { editor, speech, reader, disconnect } = setup(doc(paragraph(text("One. Two."))));
    const unregister = vi.spyOn(editor, "unregisterPlugin");
    editor.commands.setTextSelection(1);
    reader.start();
    disconnect();
    expect(reader.getSnapshot().state).toBe("idle");
    expect(unregister).toHaveBeenCalledWith(readAloudKey);
    const spoken = speech.spoken.length;
    speech.last.onend!();
    expect(speech.spoken).toHaveLength(spoken);
  });

  it("stops when the page is hidden", () => {
    const { editor, reader } = setup(doc(paragraph(text("One. Two."))));
    editor.commands.setTextSelection(1);
    reader.start();
    window.dispatchEvent(new Event("pagehide"));
    expect(reader.getSnapshot().state).toBe("idle");
  });
});
