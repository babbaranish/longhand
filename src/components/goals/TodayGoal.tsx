import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui";
import { count, plural } from "./goal-text";
import { GoalActions, type GoalView } from "./GoalItem";
import type { GoalPatch } from "./use-goals";
import type { Goal } from "@/lib/types";

const LINES = 10;

/** A page that fills with lines as the words come. The sentences beside it say the same. */
function FillingPage({ share }: { share: number }) {
  return (
    <svg viewBox="0 0 72 96" aria-hidden className="h-24 w-18 shrink-0 rounded-sm border border-line-strong bg-page">
      {Array.from({ length: LINES }, (_, i) => {
        const full = i === LINES - 1 ? 30 : 52;
        const filled = full * Math.min(1, Math.max(0, share * LINES - i));
        const y = 12 + i * 8;
        return (
          <g key={i}>
            <path d={`M10 ${y}h${full}`} className="stroke-line-strong" strokeWidth="1" />
            {filled > 0 && <path d={`M10 ${y}h${filled}`} className="stroke-green forced-colors:stroke-[CanvasText]" strokeWidth="4" />}
          </g>
        );
      })}
    </svg>
  );
}

export function TodayGoal({
  view,
  written,
  streak,
  paused,
  onSet,
  onResume,
  onChange,
  onEdit,
}: {
  /** the daily goal to show, or null when there is none to reach today */
  view: GoalView | null;
  /** today, in every book */
  written: number;
  streak: number;
  /** the daily goal for every book is paused */
  paused: boolean;
  onSet(): void;
  onResume(): void;
  onChange(goal: Goal, patch: GoalPatch): void;
  onEdit(goal: Goal): void;
}) {
  const { done = written, target = null, remaining = 0, reached = false } = view?.progress ?? {};
  return (
    <section aria-labelledby="goals-today" className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <h3 id="goals-today" className="min-w-0 text-sm font-medium wrap-anywhere">{view ? view.name : "Today"}</h3>
        {view && <GoalActions view={view} nameId="goals-today" onChange={onChange} onEdit={onEdit} />}
      </div>
      <div className="flex items-center gap-4">
        {target !== null && <FillingPage share={done / target} />}
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p className="flex items-center gap-2 font-serif text-2xl text-balance tabular-nums">
            {reached && <CircleCheck aria-hidden size={22} strokeWidth={1.75} className="shrink-0 text-green" />}
            {target === null ? `${plural(done, "word")} today` : reached ? "Done for today" : `${plural(remaining, "word")} left`}
          </p>
          {target !== null && <p className="text-sm tabular-nums">{`${count(done)} of ${plural(target, "word")} today`}</p>}
          <p className="text-sm text-ink-soft tabular-nums">
            {streak ? `You have written ${plural(streak, "day")} in a row.` : "Write today to start a row of days."}
          </p>
        </div>
      </div>
      {!view && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          {paused && <p className="w-full">Your daily goal is paused.</p>}
          <Button variant="outline" onClick={paused ? onResume : onSet}>{paused ? "Resume daily goal" : "Set a daily goal"}</Button>
        </div>
      )}
    </section>
  );
}
