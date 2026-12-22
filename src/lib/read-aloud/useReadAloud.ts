import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { revealSentence } from "@/components/editor/read-aloud-highlight";
import { IDLE, ReadAloud, type ReadAloudDeps, type ReadState } from "./reader";

export interface ReadAloudControls {
  /** False until a local voice is found. */
  supported: boolean;
  state: ReadState;
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  skip(by: 1 | -1): void;
  /** Local voices only. */
  voices: SpeechSynthesisVoice[];
  /** The voiceURI in use. */
  voice: string | null;
  setVoice(uri: string): void;
  rate: number;
  setRate(rate: number): void;
}

const browser = (): ReadAloudDeps => ({
  speech: window.speechSynthesis,
  makeUtterance: (text) => new SpeechSynthesisUtterance(text),
  lang: document.documentElement.lang,
  reveal: revealSentence,
});

/** Reads the editor's text aloud with the browser's local voices. Stops when the editor changes or the page unmounts. */
export function useReadAloud(editor: Editor | null): ReadAloudControls {
  const reader = useMemo(
    () => (editor && "speechSynthesis" in window ? new ReadAloud(editor, browser()) : null),
    [editor],
  );
  useEffect(() => reader?.connect(), [reader]);

  const subscribe = useCallback((listener: () => void) => reader?.subscribe(listener) ?? (() => {}), [reader]);
  const snapshot = useSyncExternalStore(subscribe, () => reader?.getSnapshot() ?? IDLE, () => IDLE);

  return useMemo(
    () => ({
      supported: snapshot.supported,
      state: snapshot.state,
      voices: snapshot.voices,
      voice: snapshot.voice,
      rate: snapshot.rate,
      start: () => reader?.start(),
      pause: () => reader?.pause(),
      resume: () => reader?.resume(),
      stop: () => reader?.stop(),
      skip: (by) => reader?.skip(by),
      setVoice: (uri) => reader?.setVoice(uri),
      setRate: (rate) => reader?.setRate(rate),
    }),
    [reader, snapshot],
  );
}
