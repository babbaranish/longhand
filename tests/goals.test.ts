import { describe, expect, it } from "vitest";
import { goalName, paceText, progressText, stateText } from "@/components/goals/goal-text";
import { everyBookDaily, goalProgress, goalState, wordsPerDay, type GoalContext } from "@/lib/goals";
import type { Goal } from "@/lib/types";

const today = "2026-12-20";
const goal = (fields: Partial<Goal>): Goal => ({
  id: "g", projectId: "book", nodeId: null, kind: "milestone", title: "", targetWords: null, dueOn: null,
  pausedAt: null, completedAt: null, createdAt: "", updatedAt: "", ...fields,
});
const context: GoalContext = {
  book: { today: 100, week: 700, month: 2_000 },
  all: { today: 150, week: 900, month: 3_000 },
  words: 40_000,
  nodes: [
    { id: "a", parentId: null, kind: "chapter", status: "done", wordCount: 1_000 },
    { id: "b", parentId: null, kind: "chapter", status: "drafting", wordCount: 200 },
    { id: "b1", parentId: "b", kind: "scene", status: "done", wordCount: 300 },
    { id: "page", parentId: null, kind: "page", status: "done", wordCount: 50 },
  ],
};

describe("goalState", () => {
  it("is completed before paused before overdue", () => {
    const late = { dueOn: "2026-12-19" };
    expect(goalState(goal(late), today)).toBe("overdue");
    expect(goalState(goal({ ...late, pausedAt: "x" }), today)).toBe("paused");
    expect(goalState(goal({ ...late, pausedAt: "x", completedAt: "x" }), today)).toBe("completed");
  });

  it("is still active on the due date, and after it once the goal is reached", () => {
    expect(goalState(goal({ dueOn: today }), today)).toBe("active");
    expect(goalState(goal({ dueOn: "2026-12-19" }), today, true)).toBe("active");
  });

  it("never makes a recurring goal overdue, and never completes it by itself", () => {
    expect(goalState(goal({ kind: "daily", dueOn: "2026-12-01" }), today)).toBe("active");
    expect(goalState(goal({ kind: "weekly", targetWords: 1 }), today, true)).toBe("active");
  });
});

describe("goalProgress", () => {
  it("measures recurring goals in their own time, in the book or in every book", () => {
    expect(goalProgress(goal({ kind: "daily", targetWords: 100 }), context)).toMatchObject({ done: 100, remaining: 0, reached: true });
    expect(goalProgress(goal({ kind: "daily", projectId: null, targetWords: 500 }), context)).toMatchObject({ done: 150, remaining: 350, reached: false });
    expect(goalProgress(goal({ kind: "weekly", targetWords: 1_000 }), context).done).toBe(700);
    expect(goalProgress(goal({ kind: "monthly", projectId: null, targetWords: 1_000 }), context)).toMatchObject({ done: 3_000, reached: true });
  });

  it("counts a chapter's words with its scenes, or whether it is done", () => {
    expect(goalProgress(goal({ kind: "chapter", nodeId: "b", targetWords: 800 }), context)).toMatchObject({ done: 500, remaining: 300, unit: "words" });
    expect(goalProgress(goal({ kind: "chapter", nodeId: "a" }), context)).toMatchObject({ done: 1, target: 1, unit: "chapters", reached: true });
    expect(goalProgress(goal({ kind: "chapter", nodeId: "b" }), context).reached).toBe(false);
  });

  it("counts a book's words, and its chapters without scenes and pages", () => {
    const chapters = { done: 1, total: 2 };
    expect(goalProgress(goal({ kind: "book", targetWords: 80_000 }), context)).toMatchObject({ done: 40_000, remaining: 40_000, unit: "words", chapters });
    expect(goalProgress(goal({ kind: "book" }), context)).toMatchObject({ done: 1, target: 2, remaining: 1, unit: "chapters", chapters });
    expect(goalProgress(goal({ kind: "book" }), { ...context, nodes: [] }).reached).toBe(false);
  });

  it("leaves a milestone without words to the writer", () => {
    expect(goalProgress(goal({}), context)).toMatchObject({ target: null, remaining: 0, reached: false });
    expect(goalProgress(goal({ targetWords: 30_000 }), context)).toMatchObject({ done: 40_000, reached: true });
  });
});

describe("wordsPerDay", () => {
  it("counts today and rounds up", () => {
    expect(wordsPerDay(1_000, today, today)).toBe(1_000);
    expect(wordsPerDay(1_000, "2026-12-22", today)).toBe(334);
    expect(wordsPerDay(0, "2026-12-22", today)).toBe(0);
    expect(wordsPerDay(1_000, "2026-12-19", today)).toBeNull();
  });
});

describe("the daily goal for every book", () => {
  it("is off at 0 and can be paused", () => {
    expect(everyBookDaily({ dailyGoal: 0, dailyGoalPaused: true })).toBeNull();
    expect(goalState(everyBookDaily({ dailyGoal: 500, dailyGoalPaused: false })!, today)).toBe("active");
    expect(goalState(everyBookDaily({ dailyGoal: 500, dailyGoalPaused: true })!, today)).toBe("paused");
  });
});

describe("goal words", () => {
  const chapters = new Map([["b", "Chapter 2"]]);
  const said = (g: Goal) => progressText(g, goalProgress(g, context));

  it("names goals without a title", () => {
    expect(goalName(goal({ kind: "chapter", nodeId: "b" }), chapters)).toBe("Finish Chapter 2");
    expect(goalName(goal({ kind: "daily", projectId: null }), chapters)).toBe("Daily goal for every book");
    expect(goalName(goal({ kind: "book", title: "Draft one" }), chapters)).toBe("Draft one");
  });

  it("says what is done and what is left", () => {
    expect(said(goal({ kind: "daily", targetWords: 250 }))).toBe("100 of 250 words, 150 left");
    expect(said(goal({ kind: "book" }))).toBe("1 of 2 chapters done");
    expect(said(goal({}))).toBeNull();
  });

  it("says the state and the pace", () => {
    const book = goal({ kind: "book", targetWords: 50_000, dueOn: "2026-12-29" });
    expect(stateText(book, "active", false)).toBe("In progress, due Dec 29, 2026");
    expect(stateText(goal({ kind: "daily" }), "active", true)).toBe("Done for today");
    expect(paceText(book, "active", goalProgress(book, context), today)).toBe("About 1,000 words a day to finish in time.");
    expect(paceText(book, "paused", goalProgress(book, context), today)).toBeNull();
  });
});
