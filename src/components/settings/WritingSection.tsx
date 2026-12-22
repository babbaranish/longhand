import { useRef } from "react";
import { Field, Select, Switch } from "@/components/ui";
import { EDITOR_FONTS, type EditorFont, type Preferences } from "@/lib/types";
import { Section } from "./PageFrame";
import type { SavePreferences } from "./usePreferences";

const FONTS: Record<EditorFont, { label: string; family: string }> = {
  literata: { label: "Literata", family: "'Literata Variable', Georgia, serif" },
  instrument: { label: "Instrument Sans", family: "'Instrument Sans Variable', system-ui, sans-serif" },
  "system-serif": { label: "System serif", family: "ui-serif, Georgia, serif" },
  typewriter: { label: "Typewriter", family: "ui-monospace, Menlo, monospace" },
};

const SAMPLE =
  "The kettle clicked off in the next room, and for a moment the flat was quiet enough to hear rain on the window. " +
  "She had meant to answer his letter days ago. Instead she sat with the tea going cold and read the first line again, " +
  "trying to hear it the way he would, a little too loud and sure of itself.";

const slider = "w-full accent-green touch:h-11";
/** A slider saves this long after its last move, or at once when the writer lets go. */
const SLIDER_SAVE_MS = 400;

export function WritingSection({
  prefs,
  save,
  preview,
}: {
  prefs: Preferences;
  save: SavePreferences;
  preview: (patch: Partial<Preferences>) => void;
}) {
  const font = FONTS[prefs.editorFont];

  return (
    <Section id="writing" title="Writing">
      <Field label="Font">
        <Select
          value={prefs.editorFont}
          onChange={(event) => void save({ editorFont: event.target.value as EditorFont })}
        >
          {EDITOR_FONTS.map((value) => (
            <option key={value} value={value}>
              {FONTS[value].label}
            </option>
          ))}
        </Select>
      </Field>
      <SliderField
        field="fontSize"
        label="Text size"
        min={14}
        max={28}
        step={1}
        hint={(value) => `${value} px`}
        prefs={prefs}
        save={save}
        preview={preview}
      />
      <SliderField
        field="lineHeight"
        label="Line spacing"
        min={1.3}
        max={2.2}
        step={0.1}
        hint={(value) => value.toFixed(1)}
        prefs={prefs}
        save={save}
        preview={preview}
      />
      <SliderField
        field="pageWidth"
        label="Page width"
        min={50}
        max={90}
        step={1}
        hint={(value) => `${value} characters a line`}
        prefs={prefs}
        save={save}
        preview={preview}
      />
      <p
        className="rounded-sm bg-page p-6 text-ink"
        style={{
          fontFamily: font.family,
          fontSize: `${prefs.fontSize}px`,
          lineHeight: prefs.lineHeight,
          maxWidth: `${prefs.pageWidth}ch`,
        }}
      >
        {SAMPLE}
      </p>
      <div className="grid gap-1">
        <Switch
          label="Typewriter scrolling"
          checked={prefs.typewriterScroll}
          onChange={(typewriterScroll) => void save({ typewriterScroll })}
          aria-describedby="typewriter-hint"
        />
        <p id="typewriter-hint" className="text-sm text-ink-soft">
          Keeps the line you are writing in the middle of the screen.
        </p>
      </div>
    </Section>
  );
}

type SliderKey = "fontSize" | "lineHeight" | "pageWidth";

function SliderField({
  field,
  label,
  min,
  max,
  step,
  hint,
  prefs,
  save,
  preview,
}: {
  field: SliderKey;
  label: string;
  min: number;
  max: number;
  step: number;
  hint: (value: number) => string;
  prefs: Preferences;
  save: SavePreferences;
  preview: (patch: Partial<Preferences>) => void;
}) {
  const value = prefs[field];
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function move(next: number) {
    preview({ [field]: next });
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void release(), SLIDER_SAVE_MS);
  }

  async function release() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    // A refused save is undone by the queue, so there is nothing more to do here.
    await save({ [field]: next });
  }

  return (
    <Field label={label} hint={hint(value)}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        className={slider}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          move(field === "lineHeight" ? Math.round(next * 10) / 10 : next);
        }}
        onPointerUp={() => void release()}
        onKeyUp={() => void release()}
        onBlur={() => void release()}
      />
    </Field>
  );
}
