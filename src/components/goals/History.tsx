"use client";

import { useState } from "react";
import { monthStart, totalsBy, weekStart } from "@/lib/streak";
import type { WritingStats } from "@/lib/types";
import { count, dateLabel, plural } from "./goal-text";

type Range = "days" | "weeks" | "months";
type Bar = { day: string; words: number };

const RANGES: Record<Range, { label: string; column: string; bars(days: Bar[]): Bar[]; name(day: string): string; tick: Intl.DateTimeFormatOptions | null }> = {
  days: {
    label: "14 days",
    column: "Day",
    bars: (days) => days.slice(-14),
    name: (day) => dateLabel(day, { weekday: "short", month: "short", day: "numeric" }),
    tick: { weekday: "narrow" },
  },
  weeks: {
    label: "12 weeks",
    column: "Week",
    bars: (days) => totalsBy(days, weekStart).slice(-12),
    name: (day) => `Week of ${dateLabel(day, { month: "short", day: "numeric" })}`,
    // Dates do not fit under the bars, so only the first and last week are named.
    tick: null,
  },
  months: {
    label: "12 months",
    column: "Month",
    bars: (days) => totalsBy(days, monthStart).slice(-12),
    name: (day) => dateLabel(day, { month: "long", year: "numeric" }),
    tick: { month: "narrow" },
  },
};

/** `days` are the last 366 local days in every book, oldest first. `goals` are the words to reach in each range, 0 for none. */
export function History({ days, goals }: { days: WritingStats["days"]; goals: Record<Range, number> }) {
  const [range, setRange] = useState<Range>("days");
  const { label, column, name, tick, ...shown } = RANGES[range];
  const bars = shown.bars(days);
  const goal = goals[range];
  const total = bars.reduce((sum, bar) => sum + bar.words, 0);
  const best = bars.reduce((most, bar) => (bar.words > most.words ? bar : most));
  const top = Math.max(goal, best.words, 1);
  const height = (words: number) => `${(words / top) * 100}%`;

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Show the last" className="flex gap-4 border-b border-line">
        {(Object.keys(RANGES) as Range[]).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={range === item}
            onClick={() => setRange(item)}
            className={`-mb-px inline-flex items-center border-b-2 pb-2 text-sm touch:min-h-11 ${
              range === item ? "border-ink text-ink" : "border-transparent text-ink-soft hover:text-ink"
            }`}
          >
            {RANGES[item].label}
          </button>
        ))}
      </div>
      <p className="text-sm text-pretty tabular-nums">
        {total === 0
          ? `No words in the last ${label}. They appear here once you write.`
          : `${plural(total, "word")} in the last ${label}. The most was ${count(best.words)}, ${name(best.day)}.`}
      </p>
      {total > 0 && (
        // The table below carries the same numbers, so the bars are hidden from assistive technology.
        <div aria-hidden>
          <div className="relative mt-5 flex h-32 items-end gap-1 border-b border-line-strong">
            {bars.map((bar, i) => (
              <div key={bar.day} className="group relative flex h-full flex-1 items-end">
                <div
                  className={`w-full forced-colors:bg-[CanvasText] ${i === bars.length - 1 ? "bg-green" : "bg-ink-soft"}`}
                  style={{ height: height(bar.words) }}
                />
                <span className="pointer-events-none absolute bottom-full left-1/2 mb-1 hidden -translate-x-1/2 border border-line bg-raised px-1.5 py-0.5 text-xs whitespace-nowrap group-hover:block">
                  {count(bar.words)}
                </span>
              </div>
            ))}
            {goal > 0 && (
              <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink" style={{ bottom: height(goal) }} />
            )}
          </div>
          <div className="mt-1 flex gap-1 text-xs text-ink-soft">
            {tick ? (
              bars.map((bar) => <span key={bar.day} className="flex-1 text-center">{dateLabel(bar.day, tick)}</span>)
            ) : (
              <>
                <span className="flex-1">{name(bars[0].day)}</span>
                <span>This week</span>
              </>
            )}
          </div>
          {goal > 0 && <p className="mt-2 text-xs text-ink-soft tabular-nums">{`Dashed line: your goal of ${plural(goal, "word")}.`}</p>}
        </div>
      )}
      <table className="sr-only">
        <caption>{`Words written in every book, last ${label}`}</caption>
        <thead>
          <tr>
            <th scope="col">{column}</th>
            <th scope="col">Words</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((bar) => (
            <tr key={bar.day}>
              <th scope="row">{name(bar.day)}</th>
              <td>{count(bar.words)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
