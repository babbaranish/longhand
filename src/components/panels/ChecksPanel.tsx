"use client";

import type { Editor as TiptapEditor } from "@tiptap/core";
import { ChevronDown, ChevronUp } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { Button, IconButton, useToast } from "@/components/ui";
import { ruleName, type Finding } from "@/lib/checks";
import {
  acceptSuggestion,
  checksState,
  ignoreOnce,
  showFinding,
  updateChecks,
  visibleFindings,
  type ChecksStatus,
} from "@/lib/checks/extension";
import type { Preferences } from "@/lib/types";

interface Props {
  editor: TiptapEditor | null;
  preferences: Preferences;
  onPreferences(patch: Partial<Preferences>): void;
}

type Kind = Finding["kind"];
const KIND_LABEL: Record<Kind, string> = {
  spelling: "Spelling",
  grammar: "Grammar",
  repetition: "Repeated words",
  long_sentence: "Long sentences",
};
const KINDS = Object.keys(KIND_LABEL) as Kind[];

export function ChecksPanel({ editor, preferences, onPreferences }: Props) {
  const { dictionary, ignoredRules } = preferences;
  const [hidden, setHidden] = useState<Kind[]>([]);

  const subscribe = useCallback(
    (changed: () => void) => {
      editor?.on("transaction", changed);
      return () => void editor?.off("transaction", changed);
    },
    [editor],
  );
  const read = () => (editor ? checksState(editor) : undefined);
  const state = useSyncExternalStore(subscribe, read, read);

  // The panel switches the checks on, and leaves them as they were when it closes.
  useEffect(() => {
    if (!editor || checksState(editor)?.enabled) return;
    updateChecks(editor, { enabled: true });
    return () => {
      if (!editor.isDestroyed) updateChecks(editor, { enabled: false });
    };
  }, [editor]);

  useEffect(() => {
    if (editor) updateChecks(editor, { dictionary, ignoredRules });
  }, [editor, dictionary, ignoredRules]);

  const panel = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const answered = useRef<{ button: Element; nextRows: Element[] } | null>(null);

  const onAnswer = useCallback((button: Element) => {
    const rows = Array.from(panel.current?.querySelectorAll("li") ?? []);
    const at = rows.findIndex((row) => row.contains(button));
    answered.current = { button, nextRows: [...rows.slice(at + 1), ...rows.slice(0, at).reverse()] };
  }, []);

  // An answer can take its row away at once, or a moment later with others of its kind. When the button that had the
  // keyboard goes, the nearest row that is left takes over.
  useEffect(() => {
    if (!answered.current || answered.current.button.isConnected || !panel.current) return;
    const { nextRows } = answered.current;
    answered.current = null;
    const focused = document.activeElement;
    if (focused && !focused.contains(panel.current)) return;
    const row = nextRows.find((item) => item.isConnected) ?? panel.current.querySelector("li");
    const next = (row ?? panel.current).querySelector("button");
    (next ?? status.current)?.focus();
    if (next) onAnswer(next);
  });

  if (!editor || !state) return <Note>Open a chapter to check it.</Note>;

  const findings = visibleFindings(editor.state).map(({ finding }) => finding);
  const counts = KINDS.map((kind) => ({ kind, count: findings.filter((finding) => finding.kind === kind).length }));
  // A word chosen in the text is always listed, even when its kind is hidden.
  const listed = groupWords(findings).filter(
    (places) => !hidden.includes(places[0].kind) || places.some(({ id }) => id === state.activeId),
  );
  const toggle = (kind: Kind) =>
    setHidden((kinds) => (kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind]));

  const said = statusText(state.status, findings.length, state.found);

  return (
    <div ref={panel} className="flex flex-col gap-4">
      {state.readability?.label && (
        <p className="text-sm">
          {`${state.readability.label}, with about ${Math.round(state.readability.averageSentence)} words in a sentence.`}
        </p>
      )}

      <p
        ref={status}
        role="status"
        tabIndex={-1}
        // The filters already show the count, so that line is only for a screen reader.
        className={!said || (findings.length > 0 && state.status === "ready") ? "sr-only" : "text-sm text-ink-soft"}
      >
        {said}
      </p>
      {state.status === "failed" && (
        <div>
          <Button variant="quiet" size="sm" onClick={() => updateChecks(editor, { status: "checking" })}>
            Try again
          </Button>
        </div>
      )}

      {findings.length > 0 && (
        <>
          <div role="group" aria-label="Kinds to show" className="flex flex-wrap gap-x-4 gap-y-1">
            {counts.map(
              ({ kind, count }) =>
                count > 0 && (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={!hidden.includes(kind)}
                    onClick={() => toggle(kind)}
                    className={`rounded-sm py-1 text-sm tabular-nums max-md:min-h-11 ${
                      hidden.includes(kind) ? "text-ink-soft line-through" : "text-ink"
                    }`}
                  >
                    {`${KIND_LABEL[kind]} ${count}`}
                  </button>
                ),
            )}
          </div>
          <ul className="flex flex-col border-t border-line">
            {listed.map((places) => (
              <Row
                key={places[0].kind === "spelling" ? wordKey(places[0]) : places[0].id}
                editor={editor}
                places={places}
                activeId={places.find(({ id }) => id === state.activeId)?.id ?? null}
                preferences={preferences}
                onPreferences={onPreferences}
                onAnswer={onAnswer}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function statusText(status: ChecksStatus, listed: number, found: number | null): string {
  if (status === "loading") return "Loading the spelling and grammar checker. This can take a few seconds the first time.";
  if (status === "failed") {
    return "The spelling and grammar checker didn’t load. Repeated words and long sentences are still checked.";
  }
  if (status === "checking") return listed === 0 ? "Checking this chapter..." : "";
  if (status === "off") return "";
  if (listed === 0) return "Nothing to flag in this chapter.";
  return found ? `Checked. ${found} ${found === 1 ? "finding" : "findings"} in this chapter.` : "";
}

const wordKey = ({ rule, excerpt }: Finding) => `${rule}|${excerpt}`;

/** The same spelling question about the same word is asked once, with all its places. Other findings stand alone. */
function groupWords(findings: Finding[]): Finding[][] {
  const words = new Map<string, Finding[]>();
  const groups: Finding[][] = [];
  for (const finding of findings) {
    const places = finding.kind === "spelling" ? words.get(wordKey(finding)) : undefined;
    if (places) {
      places.push(finding);
      continue;
    }
    const group = [finding];
    groups.push(group);
    if (finding.kind === "spelling") words.set(wordKey(finding), group);
  }
  return groups;
}

interface RowProps extends Props {
  editor: TiptapEditor;
  places: Finding[];
  activeId: string | null;
  onAnswer(button: Element): void;
}

// The list redraws on every keystroke. Findings stay the same objects until their text changes.
const sameRow = (a: RowProps, b: RowProps) =>
  a.editor === b.editor &&
  a.activeId === b.activeId &&
  a.preferences === b.preferences &&
  a.onPreferences === b.onPreferences &&
  a.places.length === b.places.length &&
  a.places.every((finding, index) => finding === b.places[index]);

const Row = memo(function Row({ editor, places, activeId, preferences, onPreferences, onAnswer }: RowProps) {
  const toast = useToast();
  const row = useRef<HTMLLIElement>(null);
  const [lastShown, setLastShown] = useState(0);
  const active = activeId !== null;
  const at = active ? places.findIndex(({ id }) => id === activeId) : Math.min(lastShown, places.length - 1);
  const finding = places[at];
  const { kind, rule, excerpt, message, suggestions } = finding;

  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function step(by: 1 | -1) {
    // The first press on Next shows the place the row already names.
    const next = active || by < 0 ? (at + by + places.length) % places.length : at;
    setLastShown(next);
    showFinding(editor, places[next], { focus: false });
  }

  const answer = (act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    onAnswer(event.currentTarget);
    act();
  };

  /** Moves on to the word's next place, if it has one. */
  function showNextPlace() {
    if (places.length === 1) return;
    const last = at === places.length - 1;
    setLastShown(last ? 0 : at);
    showFinding(editor, places[last ? 0 : at + 1], { focus: false });
  }

  function accept(suggestion: string) {
    if (acceptSuggestion(editor, finding, suggestion)) showNextPlace();
    else toast("The text has changed since it was checked, so nothing was replaced.", { tone: "error" });
  }

  function ignore() {
    ignoreOnce(editor, finding);
    showNextPlace();
  }

  return (
    <li
      ref={row}
      aria-current={active || undefined}
      className={`flex flex-col gap-2 border-b border-line py-3 ${active ? "-mx-2 bg-green-wash px-2 outline-2 -outline-offset-2 outline-line-strong" : ""}`}
    >
      <button
        type="button"
        onClick={() => {
          setLastShown(at);
          // On a touch screen, focus in the text would open the keyboard over this panel.
          showFinding(editor, finding, { focus: !matchMedia("(pointer: coarse)").matches });
        }}
        className="flex w-full flex-col gap-1 rounded-sm text-left"
      >
        <span className="text-xs text-ink-soft">{ruleName(rule)}</span>
        <span className="line-clamp-3 font-serif text-base wrap-anywhere">{excerpt}</span>
        <span className="text-sm text-ink-soft">{message}</span>
      </button>
      {places.length > 1 && (
        <div role="group" aria-label={`Places for ${excerpt}`} className="flex items-center justify-between">
          <p aria-live="polite" className="text-sm tabular-nums">
            {`${at + 1} of ${places.length} places`}
          </p>
          <div className="flex gap-1">
            <IconButton label="Previous place" onClick={() => step(-1)}>
              <ChevronUp size={18} strokeWidth={1.75} />
            </IconButton>
            <IconButton label="Next place" onClick={() => step(1)}>
              <ChevronDown size={18} strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      )}
      {suggestions.length > 0 && (
        <div role="group" aria-label={`Suggestions for ${excerpt}`} className="flex flex-wrap gap-1">
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion}
              variant="quiet"
              size="sm"
              className="border-line-strong! font-serif"
              onClick={answer(() => accept(suggestion))}
            >
              {suggestion || "Remove"}
            </Button>
          ))}
        </div>
      )}
      <div className="-ml-2.5 flex flex-wrap text-ink-soft">
        <Button variant="quiet" size="sm" onClick={answer(ignore)}>
          Ignore once
        </Button>
        {kind === "spelling" && (
          <Button
            variant="quiet"
            size="sm"
            onClick={answer(() =>
              onPreferences({ dictionary: [...preferences.dictionary, excerpt.replace(/['’]s$/i, "")] }),
            )}
          >
            Add to dictionary
          </Button>
        )}
        <Button
          variant="quiet"
          size="sm"
          onClick={answer(() => onPreferences({ ignoredRules: [...preferences.ignoredRules, rule] }))}
        >
          Turn off this rule
        </Button>
      </div>
    </li>
  );
}, sameRow);

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-ink-soft">{children}</p>;
}
