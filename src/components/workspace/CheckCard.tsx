import type { Editor as TiptapEditor } from "@tiptap/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { Button, useToast } from "@/components/ui";
import { dictionaryWord, ruleName, type Finding } from "@/lib/checks";
import { acceptSuggestion, cardFinding, checksState, chooseFinding, closeCard, ignoreOnce } from "@/lib/checks/extension";
import type { Preferences } from "@/lib/types";
import { placeCard } from "./place-card";

interface Props {
  editor: TiptapEditor;
  preferences: Preferences;
  onPreferences(patch: Partial<Preferences>): void;
  onAllChecks(): void;
}

const STEPS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** One underlined word, explained beside it. Typing on, or moving away from the word, closes it. */
export function CheckCard(props: Props) {
  const { editor } = props;
  const subscribe = useCallback(
    (changed: () => void) => {
      editor.on("transaction", changed);
      return () => void editor.off("transaction", changed);
    },
    [editor],
  );
  const read = () => checksState(editor)?.card ?? null;
  const card = useSyncExternalStore(subscribe, read);
  const finding = card && cardFinding(editor);
  return finding && <Card {...props} finding={finding} takesFocus={card.focus} />;
}

function Card({ editor, preferences, onPreferences, onAllChecks, finding, takesFocus }: Props & { finding: Finding; takesFocus: boolean }) {
  const toast = useToast();
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const { kind, rule, excerpt, message, suggestions } = finding;

  // Whatever closes the card, the keyboard goes back to the text, not nowhere.
  useLayoutEffect(() => {
    const box = card.current!;
    return () => {
      if (box.contains(document.activeElement) && !editor.isDestroyed) editor.view.focus();
    };
  }, [editor]);

  useLayoutEffect(() => {
    const page = document.getElementById("page")!;
    const place = () => {
      const box = card.current;
      const words = editor.view.dom.querySelectorAll(".check-active");
      if (!box || !words.length) return;
      const [first] = words[0].getClientRects();
      const word = { top: first.top, bottom: words[words.length - 1].getBoundingClientRect().bottom, left: first.left };
      const size = { width: box.offsetWidth, height: box.offsetHeight };
      const toolbar = page.querySelector(".editor-toolbar")?.getBoundingClientRect() ?? null;
      const { top, bottom } = page.getBoundingClientRect();
      const spot = placeCard(word, size, toolbar, { top, bottom, width: window.innerWidth });
      if (!spot) return void closeCard(editor);
      box.style.top = `${spot.top}px`;
      box.style.left = `${spot.left}px`;
    };
    place();
    const leave = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!card.current?.contains(target) && !target.closest(".manuscript")) closeCard(editor);
    };
    // A panel that opens beside the page moves the text without a scroll or a new window size.
    const resized = new ResizeObserver(place);
    resized.observe(page);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    document.addEventListener("pointerdown", leave);
    // Text from another device can move the word.
    editor.on("transaction", place);
    return () => {
      editor.off("transaction", place);
      resized.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, { capture: true });
      document.removeEventListener("pointerdown", leave);
    };
  }, [editor, finding]);

  useEffect(() => {
    if (takesFocus) card.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [takesFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const by = event.key === "Tab" ? (event.shiftKey ? -1 : 1) : STEPS[event.key];
    if (!by) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + by + buttons.length) % buttons.length].focus();
  }

  const answer = (act: () => void) => () => {
    closeCard(editor);
    act();
  };
  const accept = (suggestion: string) => {
    if (!acceptSuggestion(editor, finding, suggestion)) {
      toast("The text has changed since it was checked, so nothing was replaced.", { tone: "error" });
    }
  };

  return (
    <div
      ref={card} role="dialog" aria-labelledby={`${id}-rule`} aria-describedby={`${id}-message`}
      className="editor-popover fixed max-h-[calc(100dvh-1rem)] overflow-y-auto"
      onKeyDown={onKeyDown}
      // A press on a button leaves the cursor in the text, so the writer can type on.
      onMouseDown={(event) => event.preventDefault()}
      // The card comes under the mouse as the text scrolls, and must not stop it there.
      onWheel={(event) => document.getElementById("page")?.scrollBy(0, event.deltaY)}
    >
      <p id={`${id}-rule`} className="text-xs text-ink-soft">{ruleName(rule)}</p>
      <p id={`${id}-message`}>{message}</p>
      {suggestions.length > 0 && (
        <div role="group" aria-label={`Suggestions for ${excerpt}`} className="mt-2 flex flex-wrap gap-1">
          {suggestions.slice(0, 3).map((suggestion) => (
            <Button
              key={suggestion} variant="quiet" size="sm" className="border-line-strong! font-serif"
              onClick={answer(() => accept(suggestion))}
            >
              {suggestion || "Remove"}
            </Button>
          ))}
        </div>
      )}
      <div className="mt-2 -mb-1 -ml-2.5 flex flex-wrap text-ink-soft">
        <Button variant="quiet" size="sm" onClick={answer(() => ignoreOnce(editor, finding))}>Ignore once</Button>
        {kind === "spelling" && (
          <Button
            variant="quiet" size="sm"
            onClick={answer(() => onPreferences({ dictionary: [...preferences.dictionary, dictionaryWord(finding)] }))}
          >
            Add to dictionary
          </Button>
        )}
        <Button variant="quiet" size="sm" onClick={() => { chooseFinding(editor, finding); onAllChecks(); }}>All checks</Button>
      </div>
    </div>
  );
}
