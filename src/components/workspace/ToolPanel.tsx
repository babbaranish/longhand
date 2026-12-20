"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { History, MessageSquareText, Search, SpellCheck, StickyNote, Target, Users, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { Component, useEffect, useRef, type ReactNode } from "react";
import { IconButton } from "@/components/ui";
import type { Preferences, Project, ToolPanel as Tool, TreeNode } from "@/lib/types";
import { loadWhenIdle } from "./idle";

export const TOOLS: { id: Tool; label: string; icon: LucideIcon }[] = [
  { id: "search", label: "Search", icon: Search },
  { id: "checks", label: "Checks", icon: SpellCheck },
  { id: "versions", label: "Versions", icon: History },
  { id: "characters", label: "Characters", icon: Users },
  { id: "comments", label: "Comments", icon: MessageSquareText },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "goals", label: "Goals", icon: Target },
];
export const toolLabel = (tool: Tool) => TOOLS.find(({ id }) => id === tool)!.label;
export const toolButtonId = (tool: Tool) => `tool-${tool}`;

const load = {
  search: () => import("./SearchTool").then((m) => m.SearchTool),
  checks: () => import("@/components/panels/ChecksPanel").then((m) => m.ChecksPanel),
  versions: () => import("@/components/panels/VersionsPanel").then((m) => m.VersionsPanel),
  characters: () => import("@/components/panels/CharactersPanel").then((m) => m.CharactersPanel),
  comments: () => import("@/components/panels/CommentsPanel").then((m) => m.CommentsPanel),
  notes: () => import("@/components/panels/NotesPanel").then((m) => m.NotesPanel),
  goals: () => import("@/components/panels/GoalsPanel").then((m) => m.GoalsPanel),
};
/** Without this a panel opened for the first time while offline could not open. The checks engine is not part of it. */
export const loadPanels = () => loadWhenIdle(Object.values(load));

const Loading = () => <p role="status" className="p-4 text-sm text-ink-soft">Opening</p>;
const SearchTool = dynamic(load.search, { loading: Loading });
const ChecksPanel = dynamic(load.checks, { loading: Loading });
const VersionsPanel = dynamic(load.versions, { loading: Loading });
const CharactersPanel = dynamic(load.characters, { loading: Loading });
const CommentsPanel = dynamic(load.comments, { loading: Loading });
const NotesPanel = dynamic(load.notes, { loading: Loading });
const GoalsPanel = dynamic(load.goals, { loading: Loading });

export interface ToolProps {
  project: Project;
  tree: TreeNode[];
  editor: TiptapEditor | null;
  activeId: string | null;
  /** the open node when it holds text */
  textId: string | null;
  preferences: Preferences;
  /** goes up when the writer asks to search */
  find: number;
  /** goes up when a version was saved outside the panel */
  versions: number;
  onPreferences(patch: Partial<Preferences>): void;
  onOpenHit(id: string): void;
  onReplaced(nodeIds: string[]): void;
  /** Resolves when the server has all text. */
  sendText(): Promise<void>;
  onRestoring(busy: boolean): void;
  onRestored(): Promise<void>;
}

function Content({ tool, ...p }: ToolProps & { tool: Tool }) {
  const projectId = p.project.id;
  switch (tool) {
    case "search":
      return (
        <SearchTool
          find={p.find} projectId={projectId} editor={p.editor} activeNodeId={p.textId}
          onOpenNode={p.onOpenHit} onBeforeReplace={p.sendText} onReplaced={p.onReplaced}
        />
      );
    case "checks":
      return <ChecksPanel editor={p.editor} preferences={p.preferences} onPreferences={p.onPreferences} />;
    case "versions":
      return (
        <VersionsPanel
          key={p.versions} nodeId={p.textId}
          onBeforeRestore={p.sendText} onRestoring={p.onRestoring} onRestored={p.onRestored}
        />
      );
    case "characters":
      return <CharactersPanel projectId={projectId} tree={p.tree} activeNodeId={p.activeId} />;
    case "comments":
      return <CommentsPanel editor={p.editor} nodeId={p.textId} shortcut={p.preferences.shortcuts.comment} />;
    case "notes":
      return <NotesPanel projectId={projectId} tree={p.tree} activeNodeId={p.activeId} />;
    case "goals":
      return <GoalsPanel projectId={projectId} project={p.project} preferences={p.preferences} onPreferences={p.onPreferences} />;
  }
}

/** Being offline can keep a panel from loading. That must not take the page with the writer's text down with it. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p role="alert" className="text-sm text-pretty">
        This panel did not open. Your writing is not affected. Check the connection, then reload the page.
      </p>
    );
  }
}

/** The others bring 16px of their own around them. */
export const needsPadding = (tool: Tool) => tool === "search" || tool === "checks" || tool === "versions" || tool === "comments";

export const ToolContent = (props: ToolProps & { tool: Tool }) => <Safe key={props.tool}><Content {...props} /></Safe>;

/** `arrivals` goes up each time the writer opens a panel, which then takes the focus. Search puts it in its own field. */
export function ToolPanel({ arrivals, onClose, ...props }: ToolProps & { tool: Tool; arrivals: number; onClose(): void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const atHeading = props.tool !== "search";
  useEffect(() => {
    if (arrivals && atHeading) heading.current?.focus();
  }, [arrivals, atHeading]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between py-2 pr-2 pl-4">
        <h2 ref={heading} id="tool-title" tabIndex={-1} className="text-sm font-semibold outline-none">{toolLabel(props.tool)}</h2>
        <IconButton label="Close" onClick={onClose}><X aria-hidden="true" size={18} strokeWidth={1.75} /></IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className={needsPadding(props.tool) ? "px-4 pt-3 pb-8" : undefined}><ToolContent {...props} /></div>
      </div>
    </div>
  );
}
