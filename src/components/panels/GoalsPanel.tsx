"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Field, Input } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { Preferences, Project, WritingStats } from "@/lib/types";
import { localDay } from "@/lib/words";

const THROTTLE_MS = 10_000;
const GOAL_DELAY_MS = 600;
const MAX_GOAL = 100_000;

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
const streakSentence = (days: number) => (days === 0 ? "No days in a row yet." : `${plural(days, "day")} in a row.`);
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

function todaySentence(words: number, goal: number) {
  if (goal === 0) return `${plural(words, "word")} today.`;
  const left = goal - words;
  return left > 0
    ? `${plural(words, "word")} today. ${count(left)} to go to reach your daily goal.`
    : `${plural(words, "word")} today. Daily goal reached.`;
}

function DayChart({ days, goal }: { days: WritingStats["days"]; goal: number }) {
  const top = Math.max(goal, ...days.map((day) => day.words), 1);
  const height = (words: number) => `${(words / top) * 100}%`;
  return (
    <div>
      {/* The table below carries the same numbers, so the bars are hidden from assistive technology. */}
      <div className="relative flex h-32 items-end gap-1 border-b border-line" aria-hidden>
        {days.map((day) => (
          <div key={day.day} className="group relative flex h-full flex-1 items-end">
            <div className="w-full bg-ink-soft" style={{ height: height(day.words) }} />
            <span className="pointer-events-none absolute bottom-full left-1/2 mb-1 hidden -translate-x-1/2 border border-line bg-raised px-1.5 py-0.5 text-xs whitespace-nowrap text-ink group-hover:block">
              {count(day.words)}
            </span>
          </div>
        ))}
        {goal > 0 && (
          <div className="absolute inset-x-0 border-t border-dashed border-ink" style={{ bottom: height(goal) }} />
        )}
      </div>
      <div className="mt-1 flex gap-1" aria-hidden>
        {days.map((day) => (
          <span key={day.day} className="flex-1 text-center text-xs text-ink-soft">
            {new Date(`${day.day}T12:00:00`).toLocaleDateString("en-US", { weekday: "narrow" })}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Words written per day, last 14 days</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Words</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <td>{dayLabel(day.day)}</td>
              <td>{count(day.words)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GoalsPanel({
  projectId,
  project,
  preferences,
  onPreferences,
}: {
  projectId: string;
  project: Project;
  preferences: Preferences;
  onPreferences: (patch: Partial<Preferences>) => void;
}) {
  const [reload, setReload] = useState(0);
  const [stats, setStats] = useState<{ book: WritingStats; all: WritingStats } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const loadedAt = useRef(0);
  const [goalText, setGoalText] = useState(String(preferences.dailyGoal));
  const [goalError, setGoalError] = useState<string | null>(null);

  // Runs on mount and whenever the book's word count changes, at most once per 10 seconds.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const today = localDay();
      loadedAt.current = Date.now();
      Promise.all([
        api<WritingStats>(`/api/stats?projectId=${projectId}&today=${today}`, { signal: controller.signal }),
        api<WritingStats>(`/api/stats?today=${today}`, { signal: controller.signal }),
      ])
        .then(([book, all]) => {
          setStats({ book, all });
          setError(null);
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setError(err instanceof Error ? err : new Error("Something went wrong. Try again."));
        });
    }, Math.max(0, loadedAt.current + THROTTLE_MS - Date.now()));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [projectId, project.wordCount, reload]);

  const retry = () => {
    loadedAt.current = 0;
    setReload((n) => n + 1);
  };

  const goalTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingGoal = useRef<number | null>(null);
  const savePreferences = useRef(onPreferences);

  useEffect(() => {
    savePreferences.current = onPreferences;
  });

  // Saves the goal typed so far: on blur, 600 ms after the last change, and when the panel closes.
  const saveGoal = useCallback(() => {
    clearTimeout(goalTimer.current);
    if (pendingGoal.current !== null) {
      savePreferences.current({ dailyGoal: pendingGoal.current });
      pendingGoal.current = null;
    }
  }, []);

  useEffect(() => () => saveGoal(), [saveGoal]);

  const changeGoal = (text: string) => {
    setGoalText(text);
    const goal = Number(text);
    clearTimeout(goalTimer.current);
    if (text.trim() !== "" && Number.isInteger(goal) && goal >= 0 && goal <= MAX_GOAL) {
      setGoalError(null);
      pendingGoal.current = goal;
      goalTimer.current = setTimeout(saveGoal, GOAL_DELAY_MS);
    } else {
      pendingGoal.current = null;
      setGoalError(`Enter a whole number from 0 to ${count(MAX_GOAL)}.`);
    }
  };

  const target = project.targetWords;
  const left = target === null ? 0 : target - project.wordCount;

  return (
    <div className="flex flex-col gap-6 p-4">
      {error && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className={error instanceof ApiError && error.code === "offline" ? "text-ink-soft" : "text-danger"}>
            {error instanceof ApiError && error.code === "offline"
              ? "You're offline. Your numbers will update when the connection is back."
              : error.message}
          </p>
          <Button variant="quiet" size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      {!stats && !error && <p role="status" className="text-sm text-ink-soft">Loading your writing numbers.</p>}

      {stats && (
        <>
          <section aria-labelledby="goals-book" className="flex flex-col gap-1">
            <h3 id="goals-book" className="font-serif text-lg text-ink">This book</h3>
            <p className="text-ink">{plural(stats.book.today, "word")} today.</p>
            <p className="text-ink">{count(stats.book.week)} words this week.</p>
            <p className="text-ink">{streakSentence(stats.book.streak)}</p>
          </section>

          <section aria-labelledby="goals-all" className="flex flex-col gap-3">
            <h3 id="goals-all" className="font-serif text-lg text-ink">All books</h3>
            <p className="text-ink">{todaySentence(stats.all.today, preferences.dailyGoal)}</p>
            <p className="text-ink">{count(stats.all.week)} words this week.</p>
            <p className="text-ink">{streakSentence(stats.all.streak)}</p>
            {stats.all.days.every((day) => day.words === 0) ? (
              <p className="text-sm text-ink-soft">
                No words written in the last 14 days. Daily counts will appear here once you start writing.
              </p>
            ) : (
              <DayChart days={stats.all.days} goal={preferences.dailyGoal} />
            )}
          </section>
        </>
      )}

      <section aria-labelledby="goals-target" className="flex flex-col gap-2">
        <h3 id="goals-target" className="font-serif text-lg text-ink">Word target</h3>
        {target === null ? (
          <p className="text-sm text-ink-soft">
            No word target yet.{" "}
            <Link href={`/projects/${project.id}/details`} className="underline">
              Set a word target
            </Link>{" "}
            to see how far you have to go.
          </p>
        ) : (
          <p className="text-ink">
            {left > 0
              ? `${count(project.wordCount)} words written. ${count(left)} to go to reach ${count(target)}.`
              : `Target reached. ${count(project.wordCount)} words written.`}
          </p>
        )}
      </section>

      <Field
        label="Daily goal"
        hint="Words a day across all books. Set to 0 to turn the goal off."
        error={goalError ?? undefined}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_GOAL}
          step={50}
          value={goalText}
          onChange={(event) => changeGoal(event.target.value)}
          onBlur={saveGoal}
        />
      </Field>
    </div>
  );
}
