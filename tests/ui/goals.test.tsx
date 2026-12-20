import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoalItem } from "@/components/goals/GoalItem";
import { History } from "@/components/goals/History";
import { TodayGoal } from "@/components/goals/TodayGoal";
import { lastDays } from "@/lib/streak";
import type { Goal } from "@/lib/types";

const nothing = () => undefined;
const goal: Goal = {
  id: "g", projectId: "b", nodeId: null, kind: "book", title: "", targetWords: 1_000, dueOn: "2026-12-01",
  pausedAt: null, completedAt: null, createdAt: "", updatedAt: "",
};
const progress = { done: 400, target: 1_000, remaining: 600, unit: "words" as const, reached: false, chapters: { done: 1, total: 3 } };

describe("goals on the page", () => {
  it("says the state and numbers of a goal in words, with one tap to complete or pause it", () => {
    const html = renderToStaticMarkup(
      <GoalItem view={{ goal, name: "Finish the book", state: "overdue", progress }} nameId="n" today="2026-12-20" onChange={nothing} onEdit={nothing} />,
    );
    for (const words of ["400 of 1,000 words, 600 left", "1 of 3 chapters done", "Overdue, it was due Dec 1, 2026", 'aria-label="Complete"', 'aria-label="Pause"']) {
      expect(html).toContain(words);
    }
  });

  it("shows words left today, or today's words without a goal", () => {
    const rest = { written: 5, streak: 1, paused: false, onSet: nothing, onResume: nothing, onChange: nothing, onEdit: nothing };
    const daily = { goal: { ...goal, kind: "daily" as const }, name: "Daily goal", state: "active" as const, progress };
    expect(renderToStaticMarkup(<TodayGoal view={daily} {...rest} />)).toContain("600 words left");
    expect(renderToStaticMarkup(<TodayGoal view={null} {...rest} />)).toContain("5 words today");
  });

  it("gives the chart as a table too", () => {
    const days = lastDays("2026-12-20", 366).map((day) => ({ day, words: day === "2026-12-20" ? 70 : 0 }));
    const html = renderToStaticMarkup(<History days={days} goals={{ days: 50, weeks: 0, months: 0 }} />);
    expect(html.match(/<th scope="row">/g)).toHaveLength(14);
    expect(html).toContain("70 words in the last 14 days. The most was 70, Sun, Dec 20.");
  });
});
