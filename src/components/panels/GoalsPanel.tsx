"use client";

import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GoalDialog } from "@/components/goals/GoalDialog";
import { GoalItem, type GoalView } from "@/components/goals/GoalItem";
import { History } from "@/components/goals/History";
import { SprintCard } from "@/components/goals/SprintCard";
import { TodayGoal } from "@/components/goals/TodayGoal";
import { chapterNames, count, goalName, plural } from "@/components/goals/goal-text";
import { notSaved, useGoals, type GoalPatch } from "@/components/goals/use-goals";
import { Button, SaveStatus, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { EVERY_BOOK_DAILY, everyBookDaily, goalProgress, goalState, type GoalContext, type Written } from "@/lib/goals";
import { sessions } from "@/lib/manuscript/browser";
import { useLiveStats, useLiveToday } from "@/lib/manuscript/live-stats";
import type { Goal, GoalKind, Preferences, Project, TreeNode, WritingStats } from "@/lib/types";
import { localDay } from "@/lib/words";

const THROTTLE_MS = 10_000;
const SETTLE_MS = 1_000;
const MINUTE = 60_000;
/** Enough for twelve whole months. */
const HISTORY_DAYS = 366;

/** Right after midnight, or when it passes offline, the stored numbers are still about yesterday. */
const storedToday = (stats: WritingStats, today: string) => (stats.days.at(-1)?.day === today ? stats.today : 0);

/** Stored numbers with today's words as they are now: more after writing, fewer after deleting. */
function withToday(stats: WritingStats, today: string, live: number | undefined): Written {
  const stored = storedToday(stats, today);
  const change = (live ?? stored) - stored;
  return { today: stored + change, week: stats.week + change, month: stats.month + change };
}

/** The book's words as the top bar counts them. Apart from the panel, because this redraws on every key. */
function LiveSprint({ projectId, nodes, documentId }: { projectId: string; nodes: TreeNode[]; documentId: string | null }) {
  const stats = useLiveStats(documentId);
  const openNode = documentId === null ? undefined : nodes.find((node) => node.documentId === documentId);
  const stored = nodes.reduce((sum, node) => sum + node.wordCount, 0);
  return <SprintCard projectId={projectId} projectWords={stored + (stats && openNode ? stats.words - openNode.wordCount : 0)} />;
}

export function GoalsPanel({
  project,
  nodes,
  documentId,
  preferences,
  updatePreferences,
  textSavedAt,
  onTargetWords,
}: {
  project: Project;
  /** the book's live nodes */
  nodes: TreeNode[];
  /** the open draft */
  documentId: string | null;
  preferences: Preferences;
  /** Resolves to false when the change was undone. The caller tells the writer. */
  updatePreferences: (patch: Partial<Preferences>) => Promise<boolean>;
  /** Changes when the server has stored text, in any draft. */
  textSavedAt?: string | null;
  /** The book's target was changed here, or put back because it was not saved. */
  onTargetWords?: (targetWords: number | null) => void;
}) {
  const projectId = project.id;
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const [today, setToday] = useState(() => localDay());
  const [stats, setStats] = useState<{ book: WritingStats; all: WritingStats } | null>(null);
  const [statsError, setStatsError] = useState<Error | null>(null);
  const loadedAt = useRef(0);
  const { goals, error: goalsError, save, track, change, create } = useGoals(projectId, reload, onTargetWords);
  const [dialog, setDialog] = useState<{ open: boolean; goal: Goal | null; kind: GoalKind }>({ open: false, goal: null, kind: "daily" });
  const heading = useRef<HTMLHeadingElement>(null);
  const live = useLiveToday(projectId);
  const openWords = useLiveStats(documentId)?.words;

  useEffect(() => {
    const timer = setInterval(() => setToday(localDay()), MINUTE);
    return () => clearInterval(timer);
  }, []);

  // Runs on mount and after saves and changes to the chapters, at most once per 10 seconds. What is typed in between comes
  // from the open draft.
  useEffect(() => {
    const controller = new AbortController();
    // A chapter leaves the list before the server has deleted it, and then `nodes` changes once more.
    const wait = loadedAt.current && Math.max(SETTLE_MS, loadedAt.current + THROTTLE_MS - Date.now());
    const before = loadedAt.current;
    let waiting = false;
    const timer = setTimeout(() => {
      const askedAt = (loadedAt.current = Date.now());
      waiting = true;
      Promise.all([
        api<WritingStats>(`/api/stats?projectId=${projectId}&today=${today}`, { signal: controller.signal }),
        api<WritingStats>(`/api/stats?today=${today}&days=${HISTORY_DAYS}`, { signal: controller.signal }),
      ])
        .then(([book, all]) => {
          sessions().hearToday(projectId, { day: today, project: book.today, all: all.today }, askedAt);
          setStats({ book, all });
          setStatsError(null);
          waiting = false;
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setStatsError(err instanceof Error ? err : new Error("Something went wrong. Try again."));
        });
    }, wait);
    return () => {
      clearTimeout(timer);
      controller.abort();
      // A load that was cut off does not count, or the next one would wait the whole 10 seconds.
      if (waiting) loadedAt.current = before;
    };
  }, [projectId, nodes, textSavedAt, today, reload]);

  const retry = () => {
    loadedAt.current = 0;
    setReload((n) => n + 1);
  };

  const chapters = useMemo(() => chapterNames(nodes), [nodes]);
  const openNode = documentId === null ? undefined : nodes.find((node) => node.documentId === documentId);

  // A changed goal moves to another list, and the button that was pressed goes with it.
  const keepFocus = () =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    });

  function savePreferences(patch: Partial<Preferences>, onRetry?: () => void) {
    const saved = updatePreferences(patch).then((ok) => {
      if (!ok) throw new Error("That change to your goals was not saved. Try again.");
    });
    return track(saved, onRetry);
  }

  function act(goal: Goal, patch: GoalPatch) {
    const again = () => act(goal, patch);
    if (goal.id === EVERY_BOOK_DAILY) {
      const set = patch.deleted ? { dailyGoal: 0, dailyGoalPaused: false } : { dailyGoalPaused: patch.paused };
      savePreferences(set, again).catch(() => undefined);
      if (patch.deleted) {
        const back = { dailyGoal: goal.targetWords ?? 0, dailyGoalPaused: goal.pausedAt !== null };
        const undo = () => void savePreferences(back, undo).catch(() => undefined);
        toast("Daily goal turned off", { action: { label: "Undo", run: undo } });
      }
    } else {
      change(goal, patch, again).catch((err: unknown) => toast(notSaved(err), { tone: "error" }));
      if (patch.deleted) {
        // The target of a book goal is cleared with it, so it has to be sent back.
        const back = { deleted: false, ...(goal.kind === "book" && { targetWords: goal.targetWords }) };
        toast("Goal deleted", { action: { label: "Undo", run: () => act(goal, back) } });
      }
      if (patch.completed) toast("Goal completed", { action: { label: "Undo", run: () => act(goal, { completed: false }) } });
    }
    keepFocus();
  }

  const error = statsError ?? goalsError;
  const alert = error && (
    <div role="alert" className="flex flex-col items-start gap-2 text-sm">
      <p className={error instanceof ApiError && error.code === "offline" ? "text-ink-soft" : "text-danger"}>
        {error instanceof ApiError && error.code === "offline"
          ? "You're offline. Your goals will update when the connection is back."
          : error.message}
      </p>
      <Button variant="quiet" size="sm" onClick={retry}>Try again</Button>
    </div>
  );
  if (!stats || !goals) {
    return <div className="p-4">{alert ?? <p role="status" className="text-sm text-ink-soft">Loading your goals.</p>}</div>;
  }

  // The whole count of the open draft, as in the chapter list: adding what is unsaved would count it twice, or not at
  // all, for a moment while a save comes in. Only the primary draft counts, and it is the one its chapter names.
  const counted = openNode && openWords !== undefined
    ? nodes.map((node) => (node === openNode ? { ...node, wordCount: openWords } : node)) : nodes;
  const context: GoalContext = {
    book: withToday(stats.book, today, live?.project),
    all: withToday(stats.all, today, live?.all),
    words: counted.reduce((sum, node) => sum + node.wordCount, 0),
    nodes: counted,
  };
  const everyBook = everyBookDaily(preferences);
  const views = [...(everyBook ? [everyBook] : []), ...goals]
    .filter((goal) => goal.nodeId === null || chapters.has(goal.nodeId))
    .map((goal): GoalView => {
      const progress = goalProgress(goal, context);
      return { goal, name: goalName(goal, chapters), progress, state: goalState(goal, today, progress.reached) };
    });
  const inState = (state: GoalView["state"]) => views.filter((view) => view.state === state);
  const active = inState("active");
  const forToday = active.find((view) => view.goal.kind === "daily") ?? null;
  const current = [...inState("overdue"), ...active.filter((view) => view !== forToday)];
  /** The words to reach in every book, for the line in the chart. */
  const lineFor = (kind: GoalKind) =>
    active.find((view) => view.goal.kind === kind && view.goal.projectId === null)?.goal.targetWords ?? 0;

  const openDialog = (goal: Goal | null, kind: GoalKind) => setDialog({ open: true, goal, kind });
  const onEdit = (goal: Goal) => openDialog(goal, goal.kind);
  const add = () => openDialog(null, everyBook ? "weekly" : "daily");
  const items = (list: GoalView[]) =>
    list.map((view) => (
      <GoalItem key={view.goal.id} view={view} nameId={`goal-${view.goal.id}`} today={today} onChange={act} onEdit={onEdit} />
    ));
  const folded = (label: string, list: GoalView[]) =>
    list.length > 0 && (
      <details>
        <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium touch:py-3">{`${label} (${list.length})`}</summary>
        <ul aria-label={`${label} goals`} className="divide-y divide-line">{items(list)}</ul>
      </details>
    );

  const days = stats.all.days.map((day) => (day.day === today ? { ...day, words: context.all.today } : day));
  const streakNow = stats.all.streak + Number(context.all.today > 0) - Number(storedToday(stats.all, today) > 0);

  return (
    <div className="flex flex-col gap-6 p-4 pb-8">
      {alert}
      <TodayGoal
        view={forToday} written={context.all.today} streak={streakNow} paused={everyBook?.pausedAt != null}
        onSet={() => openDialog(null, "daily")} onResume={() => everyBook && act(everyBook, { paused: false })}
        onChange={act} onEdit={onEdit}
      />
      <LiveSprint projectId={projectId} nodes={nodes} documentId={documentId} />

      <section aria-labelledby="goals-list" className="flex flex-col gap-1 border-t border-line pt-5">
        <div className="flex items-center justify-between gap-2">
          <h3 ref={heading} id="goals-list" tabIndex={-1} className="font-serif text-lg outline-none">Your goals</h3>
          <Button variant="outline" size="sm" onClick={add}><Plus aria-hidden size={16} strokeWidth={1.75} />Add goal</Button>
        </div>
        <SaveStatus info={save} />
        {current.length > 0 ? (
          <ul aria-labelledby="goals-list" className="divide-y divide-line">{items(current)}</ul>
        ) : (
          <p className="pb-3 text-sm text-pretty text-ink-soft">
            {views.length > (forToday ? 1 : 0)
              ? "Nothing else to reach now."
              : "Add a goal for a week, a chapter or the whole book, and follow it here as you write."}
          </p>
        )}
        {folded("Paused", inState("paused"))}
        {folded("Completed", inState("completed"))}
      </section>

      <section aria-labelledby="goals-history" className="flex flex-col gap-4 border-t border-line pt-5">
        <h3 id="goals-history" className="font-serif text-lg">Words written</h3>
        <table className="w-full text-sm tabular-nums">
          <thead className="text-ink-soft">
            <tr>
              <td />
              <th scope="col" className="pb-1 text-right font-normal">This book</th>
              <th scope="col" className="pb-1 text-right font-normal">Every book</th>
            </tr>
          </thead>
          <tbody>
            {([["Today", "today"], ["This week", "week"], ["This month", "month"]] as const).map(([label, key]) => (
              <tr key={key}>
                <th scope="row" className="py-1 text-left font-normal">{label}</th>
                <td className="py-1 text-right">{count(context.book[key])}</td>
                <td className="py-1 text-right">{count(context.all[key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm tabular-nums">{`${plural(context.words, "word")} in this book now.`}</p>
        <History days={days} goals={{ days: lineFor("daily"), weeks: lineFor("weekly"), months: lineFor("monthly") }} />
      </section>

      <GoalDialog
        open={dialog.open} goal={dialog.goal} firstKind={dialog.kind} projectId={projectId} chapters={chapters} today={today}
        name={dialog.goal && goalName(dialog.goal, chapters)} openNodeId={openNode?.id ?? null}
        hasBookGoal={goals.some((goal) => goal.kind === "book")} dailyGoal={preferences.dailyGoal}
        onClose={() => {
          setDialog((now) => ({ ...now, open: false }));
          keepFocus();
        }}
        onCreate={create}
        onEdit={(goal, patch) => change(goal, patch)}
        onDailyGoal={(dailyGoal) => savePreferences(dialog.goal ? { dailyGoal } : { dailyGoal, dailyGoalPaused: false })}
      />
    </div>
  );
}
