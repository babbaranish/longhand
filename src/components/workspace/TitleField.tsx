"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import styles from "./workspace.module.css";

/** Key by chapter. Saves on blur or Enter, and also when the chapter or the page is left in the middle of a title. */
export function TitleField({
  title, fallback, onRename, onEnter,
}: {
  title: string;
  fallback: string;
  onRename(title: string): void;
  onEnter(): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = useRef<string | null>(null);

  function save() {
    const next = unsaved.current?.replace(/\s+/g, " ").trim();
    unsaved.current = null;
    setDraft(null);
    if (next !== undefined && next !== title) onRename(next);
  }
  const saveOnLeaving = useEffectEvent(save);
  useEffect(() => {
    const leave = () => saveOnLeaving();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  return (
    <>
      <textarea
        aria-label="Title"
        rows={1}
        maxLength={300}
        value={draft ?? title}
        placeholder={fallback}
        autoComplete="off"
        enterKeyHint="next"
        translate="no"
        onChange={(event) => {
          unsaved.current = event.target.value;
          setDraft(event.target.value);
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.blur();
          onEnter();
        }}
        className={`${styles.title} block min-h-11 w-full resize-none rounded-sm bg-transparent text-center font-serif text-3xl leading-tight text-balance print:hidden`}
      />
      {/* A text field cuts a long title off on paper, and prints a missing one in the pale colour of a hint. */}
      <p className="hidden text-center font-serif text-3xl leading-tight text-balance print:block">{draft || title || fallback}</p>
    </>
  );
}
