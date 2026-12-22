"use client";

import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { IconButton, Select } from "@/components/ui";
import { useReadAloud } from "@/lib/read-aloud/useReadAloud";
import styles from "./workspace.module.css";

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;
const RATES = [0.75, 1, 1.25, 1.5];

/**
 * Reads the open chapter aloud from the cursor, with a voice on this device. It starts when it opens, and closing it stops
 * the reading. It sits below the text, so it covers no line of it.
 */
export function ReadAloudBar({ editor, onClose }: { editor: TiptapEditor | null; onClose(): void }) {
  const read = useReadAloud(editor);
  const { supported, state, pause, resume, skip, voices, voice, setVoice, rate, setRate } = read;
  // The controls are new with every change of state, so the reading starts and stops once, with the bar.
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  useEffect(() => () => latest.current.stop(), []);
  // Browsers may find their voices only after the first question.
  useEffect(() => {
    if (supported) latest.current.start();
  }, [supported]);

  const playing = state === "playing";
  return (
    <section
      aria-label="Read aloud"
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
      className={`${styles.readAloud} flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-line border-t bg-rail px-3 py-1 text-sm`}
    >
      {supported ? (
        <>
          <IconButton label="Previous sentence" onClick={() => skip(-1)}><SkipBack {...icon} /></IconButton>
          <IconButton label={playing ? "Pause" : "Play"} autoFocus onClick={() => (playing ? pause() : state === "paused" ? resume() : read.start())}>
            {playing ? <Pause {...icon} /> : <Play {...icon} />}
          </IconButton>
          <IconButton label="Next sentence" onClick={() => skip(1)}><SkipForward {...icon} /></IconButton>
          <Select aria-label="Speed" value={rate} onChange={(event) => setRate(Number(event.target.value))} className="w-auto py-1 text-sm">
            {RATES.map((option) => <option key={option} value={option}>{`${option}×`}</option>)}
          </Select>
          <div className={`${styles.voice} min-w-0 max-w-56 flex-1`}>
            <Select aria-label="Voice" value={voice ?? ""} onChange={(event) => setVoice(event.target.value)} className="w-full min-w-0 py-1 text-sm">
              {voices.map((option) => <option key={option.voiceURI} value={option.voiceURI}>{option.name}</option>)}
            </Select>
          </div>
        </>
      ) : (
        <p className="min-w-0 flex-1 text-ink-soft">No voice is installed on this device. Longhand does not use online voices.</p>
      )}
      <IconButton label="Close read aloud" onClick={onClose}><X {...icon} /></IconButton>
    </section>
  );
}
