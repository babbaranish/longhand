import { changes } from "@/lib/editor/changes";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { readAloudKey, readAloudPlugin, showSentence } from "@/components/editor/read-aloud-highlight";
import { recall, remember } from "@/components/workspace/state";
import { type Sentence, sentenceAfter, sentenceBefore, speechText } from "./sentences";

export type ReadState = "idle" | "playing" | "paused";

export interface ReadAloudSnapshot {
  supported: boolean;
  state: ReadState;
  voices: SpeechSynthesisVoice[];
  voice: string | null;
  rate: number;
}

/** What the reader needs from the browser, so a test can put a fake in its place. */
export interface ReadAloudDeps {
  speech: Pick<SpeechSynthesis, "getVoices" | "speak" | "cancel" | "addEventListener" | "removeEventListener">;
  makeUtterance(text: string): SpeechSynthesisUtterance;
  /** The page's language. A local voice in that language is preferred. */
  lang: string;
  reveal(view: EditorView, pos: number): void;
}

export const RATE_MIN = 0.7;
export const RATE_MAX = 1.6;
const VOICE_KEY = "longhand:read-aloud-voice";
const RATE_KEY = "longhand:read-aloud-rate";

export const IDLE: ReadAloudSnapshot = { supported: false, state: "idle", voices: [], voice: null, rate: 1 };

const base = (tag: string) => tag.toLowerCase().split("-")[0];

/** The saved voice if it is still here, else a local voice in the page's language, else any local voice. */
export function pickVoice(local: SpeechSynthesisVoice[], saved: string | null, lang: string): SpeechSynthesisVoice | null {
  const language = base(lang);
  return (
    local.find((voice) => voice.voiceURI === saved) ??
    local.find((voice) => language && base(voice.lang) === language) ??
    local[0] ??
    null
  );
}

/**
 * Reads the chapter aloud one sentence at a time. Only local voices are used, and nothing is spoken without one.
 * A speech that is cancelled still fires its events later, so only the current utterance is listened to.
 */
export class ReadAloud {
  private snapshot: ReadAloudSnapshot = IDLE;
  private listeners = new Set<() => void>();
  private state: ReadState = "idle";
  private voices: SpeechSynthesisVoice[] = [];
  private chosen: SpeechSynthesisVoice | null = null;
  private preferred = recall(VOICE_KEY);
  private rate = clampRate(Number(recall(RATE_KEY)) || 1);
  /** The sentence being read or paused on. Its position follows the edits made around it. */
  private current: Sentence | null = null;
  private utterance: SpeechSynthesisUtterance | null = null;
  private registered = false;

  constructor(
    private readonly editor: Editor,
    private readonly deps: ReadAloudDeps,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Listens for voices and edits while mounted. The returned function stops reading and removes the listeners. */
  connect(): () => void {
    const { speech } = this.deps;
    const refresh = () => this.loadVoices();
    speech.addEventListener("voiceschanged", refresh);
    this.editor.on("transaction", this.onTransaction);
    window.addEventListener("pagehide", this.stop);
    this.loadVoices();
    return () => {
      speech.removeEventListener("voiceschanged", refresh);
      this.editor.off("transaction", this.onTransaction);
      window.removeEventListener("pagehide", this.stop);
      this.stop();
    };
  }

  start = () => {
    if (this.state !== "idle" || !this.chosen) return;
    const next = sentenceAfter(this.editor.state.doc, this.editor.state.selection.from);
    if (!next) return;
    if (!this.registered) {
      this.editor.registerPlugin(readAloudPlugin);
      this.registered = true;
    }
    this.setState("playing");
    this.move(next);
    this.speak();
  };

  pause = () => {
    if (this.state !== "playing") return;
    this.silence();
    this.setState("paused");
  };

  resume = () => {
    if (this.state !== "paused" || !this.current) return;
    this.setState("playing");
    this.speak();
  };

  stop = () => {
    // Cleared first, so that the events of the cancelled speech are ignored.
    this.silence();
    this.current = null;
    if (this.registered) this.editor.unregisterPlugin(readAloudKey);
    this.registered = false;
    this.setState("idle");
  };

  skip = (by: 1 | -1) => {
    if (this.state === "idle" || !this.current) return;
    const { doc } = this.editor.state;
    const target = by > 0 ? sentenceAfter(doc, this.current.to) : sentenceBefore(doc, this.current.from);
    if (!target) return;
    this.move(target);
    this.restart();
  };

  setVoice = (uri: string) => {
    const voice = this.voices.find((v) => v.voiceURI === uri);
    if (!voice) return;
    this.preferred = uri;
    remember(VOICE_KEY, uri);
    this.chosen = voice;
    this.publish();
    this.restart();
  };

  setRate = (rate: number) => {
    if (!Number.isFinite(rate)) return;
    this.rate = clampRate(rate);
    remember(RATE_KEY, String(this.rate));
    this.publish();
    this.restart();
  };

  private onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged || !this.current) return;
    const mapping = changes(transaction);
    this.current = { from: mapping.map(this.current.from, 1), to: mapping.map(this.current.to, -1) };
  };

  private loadVoices() {
    this.voices = this.deps.speech.getVoices().filter((voice) => voice.localService === true);
    const chosen = pickVoice(this.voices, this.preferred, this.deps.lang);
    const changed = chosen?.voiceURI !== this.chosen?.voiceURI;
    this.chosen = chosen;
    this.publish();
    if (changed) this.restart();
  }

  private move(sentence: Sentence) {
    this.current = sentence;
    showSentence(this.editor, sentence);
    this.deps.reveal(this.editor.view, sentence.from);
  }

  private speak() {
    if (!this.chosen) {
      this.stop();
      return;
    }
    const text = speechText(this.editor.state.doc, this.current!);
    // Deleted since it was found: the next one is read instead.
    if (!text) return this.next();
    const utterance = this.deps.makeUtterance(text);
    utterance.voice = this.chosen;
    utterance.rate = this.rate;
    utterance.onend = () => {
      if (this.utterance === utterance) this.next();
    };
    utterance.onerror = () => {
      if (this.utterance === utterance) this.stop();
    };
    this.utterance = utterance;
    this.deps.speech.speak(utterance);
  }

  private next() {
    if (!this.current) return this.stop();
    const sentence = sentenceAfter(this.editor.state.doc, this.current.to);
    if (!sentence) return this.stop();
    this.move(sentence);
    this.speak();
  }

  /** Speaks the current sentence again, for when the voice, speed or position changed. */
  private restart() {
    if (this.state !== "playing") return;
    this.silence();
    if (!this.chosen) return this.stop();
    this.speak();
  }

  private silence() {
    this.utterance = null;
    this.deps.speech.cancel();
  }

  private setState(state: ReadState) {
    this.state = state;
    this.publish();
  }

  private publish() {
    this.snapshot = {
      supported: this.voices.length > 0,
      state: this.state,
      voices: this.voices,
      voice: this.chosen?.voiceURI ?? null,
      rate: this.rate,
    };
    for (const listener of this.listeners) listener();
  }
}

function clampRate(rate: number) {
  return Math.min(RATE_MAX, Math.max(RATE_MIN, rate));
}
