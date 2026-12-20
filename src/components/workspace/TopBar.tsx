"use client";

import { BookOpen, Focus, Library, Menu as MenuIcon, PanelLeft } from "lucide-react";
import Link from "next/link";
import type { PointerEvent, ReactNode, SyntheticEvent } from "react";
import { Button, IconButton, Menu } from "@/components/ui";
import type { ToolPanel as Tool } from "@/lib/types";
import { SaveWords } from "./SaveState";
import { toolButtonId, TOOLS } from "./ToolPanel";
import styles from "./workspace.module.css";

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;
const link = "flex h-9 shrink-0 items-center gap-2 rounded-sm px-2.5 text-sm font-medium hover:bg-ink/8 active:bg-ink/12";

/** Kept on the button itself until the pointer leaves it or the focus comes back to it. */
const markPressed = (pressed: boolean) => (event: SyntheticEvent) =>
  void (event.target as Element).closest("button")?.toggleAttribute("data-pressed", pressed);
const unmark = markPressed(false);
/** Going from the button's icon to the button itself is not leaving it. */
const onPointerOut = (event: PointerEvent) => {
  const button = (event.target as Element).closest("button");
  if (!button?.contains(event.relatedTarget as Node | null)) unmark(event);
};

export function TopBar({
  projectId, title, textId, counts, chaptersShown, tool, onChapters, onTool, onFocusMode, onDetails,
}: {
  projectId: string;
  title: string;
  textId: string | null;
  counts: ReactNode;
  chaptersShown: boolean;
  tool: Tool | null;
  onChapters(): void;
  onTool(tool: Tool): void;
  onFocusMode(): void;
  onDetails(): void;
}) {
  return (
    <header className={`${styles.bar} shrink-0`} onClick={markPressed(true)} onPointerOut={onPointerOut} onFocus={unmark}>
      <div data-fades className="flex h-12 items-center gap-1 px-2 max-lg:px-1">
        <Link href="/" className={`${link} max-lg:size-11 max-lg:justify-center max-lg:px-0`}>
          <Library {...icon} />
          <span className="max-lg:sr-only">Shelf</span>
        </Link>
        <IconButton label="Chapters" active={chaptersShown} className="max-lg:size-11" onClick={onChapters}>
          <PanelLeft {...icon} />
        </IconButton>
        <div className="mx-2 flex min-w-0 flex-1 items-baseline gap-4">
          <p title={title} className="min-w-24 truncate font-serif max-lg:hidden">{title}</p>
          {textId && <SaveWords nodeId={textId} />}
        </div>

        <p className="mr-2 shrink-0 text-sm text-ink-soft tabular-nums max-lg:hidden">{counts}</p>
        <div role="group" aria-label="Tools" className="flex max-lg:hidden">
          {TOOLS.map(({ id, label, icon: Icon }) => (
            <IconButton key={id} id={toolButtonId(id)} label={label} active={tool === id} onClick={() => onTool(id)}>
              <Icon {...icon} />
            </IconButton>
          ))}
        </div>
        <div className="flex max-lg:hidden">
          <IconButton label="Focus mode" onClick={onFocusMode}><Focus {...icon} /></IconButton>
          <Link href={`/projects/${projectId}/details`} className={link}>Book details</Link>
        </div>

        <div className="lg:hidden">
          <Menu
            label="Tools and book details"
            trigger={<span className="flex size-11 items-center justify-center"><MenuIcon {...icon} /></span>}
            items={[
              ...TOOLS.map(({ id, label, icon: Icon }) => ({ label, icon: Icon, onSelect: () => onTool(id) })),
              { label: "Focus mode", icon: Focus, onSelect: onFocusMode },
              { label: "Book details", icon: BookOpen, onSelect: onDetails },
            ]}
          />
        </div>
      </div>
    </header>
  );
}

/** All that is left of the bar in focus mode. It keeps the bar's height, so the text stays where it was. */
export function FocusBar({ textId, onLeave }: { textId: string | null; onLeave(): void }) {
  return (
    <header className="shrink-0">
      <div data-fades className="flex h-12 items-center justify-end gap-3 px-2">
        {textId && <SaveWords nodeId={textId} onlyTrouble />}
        <Button variant="quiet" size="sm" className="text-ink-soft max-lg:h-11" onClick={onLeave}>Leave focus mode</Button>
      </div>
    </header>
  );
}
