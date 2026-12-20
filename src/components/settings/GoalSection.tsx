"use client";
import { useState } from "react";
import { Field, Input, Switch } from "@/components/ui";
import type { Preferences } from "@/lib/types";
import { Section } from "./PageFrame";
import type { SavePreferences } from "./usePreferences";

export function GoalSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  const [text, setText] = useState(String(prefs.dailyGoal));
  const [error, setError] = useState<string | null>(null);

  async function commit() {
    const value = Number(text);
    if (!/^\d+$/.test(text.trim()) || value > 100_000) {
      setError("Enter a whole number from 0 to 100,000.");
      return;
    }
    setError(null);
    if (value === prefs.dailyGoal) return;
    if (!(await save({ dailyGoal: value }))) setText(String(prefs.dailyGoal));
  }

  return (
    <Section id="goal" title="Daily goal">
      <Field label="Words a day" hint="In every book together. Set to 0 to turn the goal off." error={error ?? undefined}>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={100_000}
          className="max-w-40"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") void commit();
          }}
        />
      </Field>
      {prefs.dailyGoal > 0 && (
        <Switch
          label="Pause the daily goal"
          checked={prefs.dailyGoalPaused}
          onChange={(dailyGoalPaused) => void save({ dailyGoalPaused })}
        />
      )}
    </Section>
  );
}
