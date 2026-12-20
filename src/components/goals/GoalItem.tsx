"use client";

import {
  Check, CircleCheck, CircleDashed, Ellipsis, Pause, Pencil, Play, Power, RotateCcw, Trash2, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { IconButton, Menu, type MenuItem } from "@/components/ui";
import { EVERY_BOOK_DAILY, isRecurring, type GoalProgress, type GoalState } from "@/lib/goals";
import type { Goal } from "@/lib/types";
import { paceText, plural, progressText, stateText } from "./goal-text";
import type { GoalPatch } from "./use-goals";

export interface GoalView {
  goal: Goal;
  name: string;
  state: GoalState;
  progress: GoalProgress;
}

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;

interface ActionProps {
  view: GoalView;
  /** id of the element that names the goal */
  nameId: string;
  onChange(goal: Goal, patch: GoalPatch): void;
  onEdit(goal: Goal): void;
}

/** One tap for the usual change, the rest in a menu. */
export function GoalActions({ view: { goal, name, state }, nameId, onChange, onEdit }: ActionProps) {
  const button = (label: string, Icon: LucideIcon, patch: GoalPatch) => (
    <IconButton label={label} aria-describedby={nameId} onClick={() => onChange(goal, patch)}><Icon {...icon} /></IconButton>
  );
  const open = state === "active" || state === "overdue";
  const everyBook = goal.id === EVERY_BOOK_DAILY;
  const items: MenuItem[] = [
    { label: "Edit", icon: Pencil, onSelect: () => onEdit(goal) },
    ...(open && isRecurring(goal) && !everyBook
      ? [{ label: "Mark as completed", icon: Check, onSelect: () => onChange(goal, { completed: true }) }]
      : []),
    everyBook
      ? { label: "Turn off", icon: Power, onSelect: () => onChange(goal, { deleted: true }) }
      : { label: "Delete", icon: Trash2, danger: true, onSelect: () => onChange(goal, { deleted: true }) },
  ];
  return (
    <div className="-mt-1.5 -mr-2 flex shrink-0">
      {open && !isRecurring(goal) && button("Complete", Check, { completed: true })}
      {open && button("Pause", Pause, { paused: true })}
      {state === "paused" && button("Resume", Play, { paused: false })}
      {state === "completed" && button("Reopen", RotateCcw, { completed: false })}
      <Menu
        label={`More for ${name}`}
        trigger={<span className="flex size-9 items-center justify-center touch:size-11"><Ellipsis {...icon} /></span>}
        items={items}
      />
    </div>
  );
}

const STATE_ICONS: Record<GoalState, LucideIcon> = {
  active: CircleDashed, overdue: TriangleAlert, paused: Pause, completed: CircleCheck,
};

export function GoalItem({ today, ...actions }: ActionProps & { today: string }) {
  const { goal, name, state, progress } = actions.view;
  const StateIcon = state === "active" && progress.reached ? CircleCheck : STATE_ICONS[state];
  const said = progressText(goal, progress);
  const pace = paceText(goal, state, progress, today);
  const { chapters } = progress;
  return (
    <li className="flex flex-col gap-1.5 py-4">
      <div className="flex items-start justify-between gap-2">
        <h4 id={actions.nameId} className="min-w-0 text-sm font-medium wrap-anywhere">{name}</h4>
        <GoalActions {...actions} />
      </div>
      {/* The sentence below says the same. */}
      {progress.target !== null && (
        <div aria-hidden className="h-2 overflow-hidden rounded-sm border border-line-strong">
          <div
            className="h-full bg-green transition-[width] duration-150 ease-out forced-colors:bg-[CanvasText]"
            style={{ width: `${Math.min(100, (progress.done / (progress.target || 1)) * 100)}%` }}
          />
        </div>
      )}
      {said && <p className="text-sm tabular-nums">{said}</p>}
      {chapters && progress.unit === "words" && (
        <p className="text-sm text-ink-soft tabular-nums">{`${chapters.done} of ${plural(chapters.total, "chapter")} done`}</p>
      )}
      <p className="flex items-start gap-1.5 text-sm text-ink-soft">
        <StateIcon aria-hidden size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
        {stateText(goal, state, progress.reached)}
      </p>
      {pace && <p className="text-sm text-ink-soft tabular-nums">{pace}</p>}
    </li>
  );
}
