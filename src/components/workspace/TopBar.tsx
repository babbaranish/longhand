"use client";

import { BookOpen, Ellipsis, Focus, Keyboard, Library, ListTree, Menu as MenuIcon, PanelLeft, Search, StickyNote, Users, Volume2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PointerEvent, ReactNode, SyntheticEvent } from "react";
import { Keys } from "@/components/settings/Keys";
import { SprintStatus } from "@/components/goals/SprintStatus";
import { Button, IconButton, Menu } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { useLiveStats } from "@/lib/manuscript/live-stats";
import type { ShortcutAction, ToolPanel as Tool } from "@/lib/types";
import { OUTLINE_KEYS } from "./state";
import { toolButtonId, TOOLS } from "./ToolPanel";
import styles from "./workspace.module.css";

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;
const link = "flex h-9 shrink-0 items-center justify-center gap-2 rounded-sm px-2.5 text-sm font-medium hover:bg-ink/8 active:bg-ink/12 touch:h-11 touch:min-w-11";

/** From 75rem there is room for a name under each icon, in a bar that is no higher for it. */
const named = "min-[75rem]:h-10! min-[75rem]:w-auto! min-[75rem]:min-w-11 min-[75rem]:flex-col min-[75rem]:gap-1 min-[75rem]:px-0.5! min-[80rem]:px-1!";
const Name = ({ children }: { children: string }) => (
  <span aria-hidden="true" className="text-xs leading-none font-normal whitespace-nowrap max-[75rem]:hidden">{children}</span>
);
const SHORTCUTS = "/settings#shortcuts";
/** The writer's own keys that open a tool. */
const TOOL_KEYS: Partial<Record<Tool, ShortcutAction>> = { search: "search", comments: "comment" };

/** Kept on the button itself until the pointer leaves it or the focus comes back to it. */
const markPressed = (pressed: boolean) => (event: SyntheticEvent) =>
  void (event.target as Element).closest("button")?.toggleAttribute("data-pressed", pressed);
const unmark = markPressed(false);
/** Going from the button's icon to the button itself is not leaving it. */
const onPointerOut = (event: PointerEvent) => {
  const button = (event.target as Element).closest("button");
  if (!button?.contains(event.relatedTarget as Node | null)) unmark(event);
};

/**
 * Everything here keeps its size but the book's title, which gives way. From lg the tools are in the bar, below that in
 * a menu. On a phone they are in the bar at the bottom, see BottomBar, and the save status has a row of its own.
 */
export function TopBar({
  projectId, title, status, chaptersShown, tool, outlineShown, shortcuts, reading, onChapters, onTool, onFocusMode, onDetails, onReadAloud,
}: {
  projectId: string;
  title: string;
  status: ReactNode;
  chaptersShown: boolean;
  tool: Tool | null;
  outlineShown: boolean;
  /** For the tooltips. */
  shortcuts?: Record<ShortcutAction, string>;
  reading: boolean;
  onChapters(): void;
  onTool(tool: Tool): void;
  onFocusMode(): void;
  onDetails(): void;
  onReadAloud(): void;
}) {
  const router = useRouter();
  const isOpen = (id: Tool) => (id === "outline" ? outlineShown : tool === id);
  const keysOf = (action: ShortcutAction | undefined) => {
    const keys = action && shortcuts?.[action];
    return keys ? <Keys keys={keys} /> : undefined;
  };
  return (
    <header className={`${styles.bar} shrink-0`} onClick={markPressed(true)} onPointerOut={onPointerOut} onFocus={unmark}>
      <div data-fades className={`${styles.barItems} flex min-h-12 items-center gap-x-1 px-2 max-lg:px-1`}>
        <Link href="/" title="Shelf" className={link}>
          <Library {...icon} />
          <span className="max-xl:sr-only">Shelf</span>
        </Link>
        <span className="contents max-md:hidden">
          <IconButton label="Chapters" keys={keysOf("toggleChapters")} active={chaptersShown} className={named} onClick={onChapters}>
            <PanelLeft {...icon} /><Name>Chapters</Name>
          </IconButton>
          <span className="lg:hidden">
            <IconButton label="Outline" active={outlineShown} onClick={() => onTool("outline")}><ListTree {...icon} /></IconButton>
          </span>
        </span>
        <p title={title} className="mx-2 min-w-0 flex-1 truncate font-serif">{title}</p>
        <div className={`${styles.status} shrink-0`}>{status}</div>

        <div role="group" aria-label="Tools" className="ml-2 flex max-lg:hidden">
          {TOOLS.map(({ id, label, icon: Icon }) => (
            <IconButton
              key={id} id={toolButtonId(id)} label={label} keys={id === "outline" ? <Keys keys={OUTLINE_KEYS} /> : keysOf(TOOL_KEYS[id])}
              active={isOpen(id)} className={named} onClick={() => onTool(id)}
            >
              <Icon {...icon} /><Name>{label}</Name>
            </IconButton>
          ))}
        </div>
        <div className="flex max-lg:hidden">
          <IconButton label="Focus mode" keys={keysOf("focusMode")} className={named} onClick={onFocusMode}>
            <Focus {...icon} /><Name>Focus</Name>
          </IconButton>
          <IconButton label="Read aloud" active={reading} onClick={onReadAloud}>
            <Volume2 {...icon} />
          </IconButton>
          <Link href={`/projects/${projectId}/details`} title="Book details" className={cx(link, named)}>
            <BookOpen {...icon} /><Name>Details</Name>
            <span className="sr-only">Book details</span>
          </Link>
          <Link href={SHORTCUTS} title="Keyboard shortcuts" className={cx(link, named)}>
            <Keyboard {...icon} /><Name>Shortcuts</Name>
            <span className="sr-only">Keyboard shortcuts</span>
          </Link>
        </div>

        <div className="max-md:hidden lg:hidden">
          <Menu
            label="Tools and book details"
            trigger={<span className="flex size-11 items-center justify-center"><MenuIcon {...icon} /></span>}
            items={[
              ...TOOLS.map(({ id, label, icon: Icon }) => ({ label, icon: Icon, onSelect: () => onTool(id) })),
              { label: "Focus mode", icon: Focus, onSelect: onFocusMode },
              { label: "Read aloud", icon: Volume2, onSelect: onReadAloud },
              { label: "Book details", icon: BookOpen, onSelect: onDetails },
              { label: "Keyboard shortcuts", icon: Keyboard, onSelect: () => router.push(SHORTCUTS) },
            ]}
          />
        </div>
        <div className="md:hidden">
          <IconButton label="Search" onClick={() => onTool("search")}><Search {...icon} /></IconButton>
        </div>
      </div>
    </header>
  );
}

/** The sprint's words are the book's, live. Its own component, so the words redraw only the sprint and not the bar. */
export function LiveSprint({ projectId, documentId, storedProjectWords, storedWords, onOpen }: {
  projectId: string;
  documentId: string | null;
  /** The book's count as the server last gave it, and the part of it that is the open draft's, as in SaveState. */
  storedProjectWords: number;
  storedWords: number | null;
  onOpen(): void;
}) {
  const stats = useLiveStats(documentId);
  const words = storedProjectWords + (stats && storedWords !== null ? stats.words - storedWords : 0);
  return <SprintStatus projectId={projectId} projectWords={words} onOpen={onOpen} />;
}

/** All that is left of the bar in focus mode. It keeps the bar's height, so the text stays where it was. */
export function FocusBar({ status, onLeave }: { status: ReactNode; onLeave(): void }) {
  return (
    <header className="shrink-0">
      <div data-fades className="flex h-12 items-center justify-end gap-3 px-2">
        {status}
        <Button variant="quiet" size="sm" className="text-ink-soft touch:h-11" onClick={onLeave}>Leave focus mode</Button>
      </div>
    </header>
  );
}

export type Place = "chapters" | "outline" | "characters" | "notes" | "more";
const PLACES: { id: Place; label: string; icon: LucideIcon }[] = [
  { id: "chapters", label: "Chapters", icon: PanelLeft },
  { id: "outline", label: "Outline", icon: ListTree },
  { id: "characters", label: "Characters", icon: Users },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "more", label: "More", icon: Ellipsis },
];

/** The way around the book on a phone. It takes its own room below the page, and goes while the keyboard is up. */
export function BottomBar({ current, onGo }: { current: Place | null; onGo(place: Place): void }) {
  return (
    <nav aria-label="Book" className={styles.places}>
      {PLACES.map(({ id, label, icon: Icon }) => (
        <button
          key={id} type="button" title={label} onClick={() => onGo(id)}
          aria-current={id === "outline" && current === id ? "page" : undefined}
          aria-haspopup={id === "outline" ? undefined : "dialog"}
          className={cx("flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-sm text-xs", current === id ? "font-semibold text-green" : "text-ink")}
        >
          <Icon {...icon} size={20} />
          <span className={styles.placeName}>{label}</span>
        </button>
      ))}
    </nav>
  );
}

/** What the bottom bar has no room for. */
export function MoreTools({ onTool, onFocusMode, onDetails, onReadAloud }: {
  onTool(tool: Tool): void; onFocusMode(): void; onDetails(): void; onReadAloud(): void;
}) {
  const others = TOOLS.filter(({ id }) => !PLACES.some((place) => place.id === id));
  const row = (label: string, Icon: LucideIcon, onClick: () => void) => (
    <li key={label}>
      <button type="button" onClick={onClick} className="flex min-h-11 w-full items-center gap-3 rounded-sm px-2 text-left hover:bg-ink/8">
        <Icon {...icon} />
        {label}
      </button>
    </li>
  );
  return (
    <ul className="-mx-2 flex flex-col">
      {others.map(({ id, label, icon: Icon }) => row(label, Icon, () => onTool(id)))}
      {row("Focus mode", Focus, onFocusMode)}
      {row("Read aloud", Volume2, onReadAloud)}
      {row("Book details", BookOpen, onDetails)}
    </ul>
  );
}
