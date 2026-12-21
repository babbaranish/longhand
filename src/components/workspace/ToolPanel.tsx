"use client";

import type { Editor as TiptapEditor } from "@tiptap/react";
import { History, Layers, ListTree, MessageSquareText, Search, SpellCheck, StickyNote, Target, Users, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import type { DraftResult } from "@/components/drafts/draft-list";
import { useDrafts } from "@/components/drafts/use-drafts";
import { IconButton } from "@/components/ui";
import type { Preferences, Project, ToolPanel as Tool, TreeNode } from "@/lib/types";
import { onTextSaved } from "@/lib/manuscript/local";
import { loadWhenIdle } from "./idle";
import type { Panel } from "./state";

export const TOOLS: { id: Tool; label: string; icon: LucideIcon }[] = [
  { id: "outline", label: "Outline", icon: ListTree },
  { id: "drafts", label: "Drafts", icon: Layers },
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
  outline: () => import("@/components/outline/OutlineView").then((m) => m.OutlineView),
  entry: () => import("@/components/entries/EntryView").then((m) => m.EntryView),
  drafts: () => import("@/components/drafts/DraftsPanel").then((m) => m.DraftsPanel),
  versions: () => import("@/components/panels/VersionsPanel").then((m) => m.VersionsPanel),
  characters: () => import("@/components/panels/CharactersPanel").then((m) => m.CharactersPanel),
  comments: () => import("@/components/panels/CommentsPanel").then((m) => m.CommentsPanel),
  notes: () => import("@/components/panels/NotesPanel").then((m) => m.NotesPanel),
  goals: () => import("@/components/panels/GoalsPanel").then((m) => m.GoalsPanel),
  compare: () => import("@/components/drafts/CompareView").then((m) => m.CompareView),
};
/** Without this a panel opened for the first time while offline could not open. The checks engine is not part of it. */
export const loadPanels = () => loadWhenIdle(Object.values(load));

const Loading = () => <p role="status" className="p-4 text-sm text-ink-soft">Opening</p>;
const SearchTool = dynamic(load.search, { loading: Loading });
const ChecksPanel = dynamic(load.checks, { loading: Loading });
const DraftsPanel = dynamic(load.drafts, { loading: Loading });
const VersionsPanel = dynamic(load.versions, { loading: Loading });
const CharactersPanel = dynamic(load.characters, { loading: Loading });
const CommentsPanel = dynamic(load.comments, { loading: Loading });
const NotesPanel = dynamic(load.notes, { loading: Loading });
const GoalsPanel = dynamic(load.goals, { loading: Loading });
/** These take the place of the page. */
export const OutlineView = dynamic(load.outline, { loading: Loading });
export const EntryView = dynamic(load.entry, { loading: Loading });
export const CompareView = dynamic(load.compare, { loading: Loading });

export interface ToolProps {
  project: Project;
  tree: TreeNode[];
  /** null while something else is in the page's place */
  editor: TiptapEditor | null;
  activeId: string | null;
  /** the open node when it holds text */
  textNode: TreeNode | null;
  /** the open draft */
  documentId: string | null;
  /** the character or note in the page's place */
  entryId: string | null;
  preferences: Preferences;
  /** goes up when the writer asks to search */
  find: number;
  /** goes up when a version was saved outside the panel */
  versions: number;
  /** Resolves to false when the change was undone. */
  onPreferences(patch: Partial<Preferences>): Promise<boolean>;
  onTargetWords(words: number | null): void;
  onOpenHit(id: string): void;
  onCloseSearch(): void;
  /** what was selected in the text when the writer asked to search */
  selectedText: string;
  onReplaced(nodeIds: string[]): void;
  onOpenDraft(documentId: string): void;
  onCompare(left: string, right: string): void;
  onDrafts(change: DraftResult): void;
  /** These two must keep their identity. */
  onOpenCharacter(id: string, options: { editing: boolean }): void;
  onOpenNote(id: string, options: { editing: boolean }): void;
  /** Resolves when the server has all text. */
  sendText(): Promise<void>;
  onRestoring(busy: boolean): void;
  onRestored(): Promise<void>;
}

type VersionsProps = Omit<ComponentProps<typeof VersionsPanel>, "draftName">;
/** The name matters only when there is more than one draft. */
function NamedVersions({ nodeId, ...props }: VersionsProps & { nodeId: string }) {
  const { drafts } = useDrafts(nodeId);
  const name = drafts && drafts.length > 1 ? drafts.find((draft) => draft.id === props.documentId)?.name : null;
  return <VersionsPanel draftName={name} {...props} />;
}

/** Hears of every draft that reaches the server, so that the goals can be read again. */
function GoalsTool(props: Omit<ComponentProps<typeof GoalsPanel>, "textSavedAt">) {
  const [savedAt, setSavedAt] = useState<string | null>(null);
  useEffect(() => onTextSaved(() => setSavedAt(new Date().toISOString())), []);
  return <GoalsPanel textSavedAt={savedAt} {...props} />;
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-soft">{children}</p>;

function Content({ tool, ...p }: ToolProps & { tool: Panel }) {
  const projectId = p.project.id;
  const entries = { projectId, nodes: p.tree, currentNodeId: p.activeId, openId: p.entryId };
  switch (tool) {
    case "search":
      return (
        <SearchTool
          find={p.find} projectId={projectId} editor={p.editor} documentId={p.documentId}
          onOpenNode={p.onOpenHit} onBeforeReplace={p.sendText} onReplaced={p.onReplaced}
          onClose={p.onCloseSearch} selectedText={p.selectedText}
        />
      );
    case "checks":
      return <ChecksPanel editor={p.editor} preferences={p.preferences} onPreferences={p.onPreferences} />;
    case "drafts":
      if (!p.textNode || !p.documentId) return <Note>Open a chapter to see its drafts.</Note>;
      return (
        <DraftsPanel
          key={p.textNode.id} node={p.textNode} documentId={p.documentId}
          onOpen={p.onOpenDraft} onCompare={p.onCompare} onChange={p.onDrafts}
        />
      );
    case "versions":
      if (!p.textNode) return <Note>Open a chapter to see its versions.</Note>;
      return (
        <NamedVersions
          key={p.versions} nodeId={p.textNode.id} documentId={p.documentId}
          onBeforeRestore={p.sendText} onRestoring={p.onRestoring} onRestored={p.onRestored}
        />
      );
    case "characters":
      return <CharactersPanel {...entries} onOpen={p.onOpenCharacter} />;
    case "comments":
      return <CommentsPanel editor={p.editor} documentId={p.documentId} shortcut={p.preferences.shortcuts.comment} />;
    case "notes":
      return <NotesPanel {...entries} onOpen={p.onOpenNote} />;
    case "goals":
      return (
        <GoalsTool
          project={p.project} nodes={p.tree} documentId={p.documentId} preferences={p.preferences}
          updatePreferences={p.onPreferences} onTargetWords={p.onTargetWords}
        />
      );
  }
}

/** Being offline can keep a panel from loading. That must not take the page with the writer's text down with it. */
export class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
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
export const needsPadding = (tool: Panel) => !["characters", "notes", "goals"].includes(tool);

export const ToolContent = (props: ToolProps & { tool: Panel }) => <Safe key={props.tool}><Content {...props} /></Safe>;

/** `arrivals` goes up each time the writer opens a panel, which then takes the focus. Search puts it in its own field. */
export function ToolPanel({ arrivals, onClose, ...props }: ToolProps & { tool: Panel; arrivals: number; onClose(): void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const atHeading = props.tool !== "search";
  useEffect(() => {
    if (arrivals && atHeading) heading.current?.focus();
  }, [arrivals, atHeading]);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    // Words in a field are not to be lost by it, and a dialog closes alone.
    if ((event.target as Element).closest("input, textarea, select, dialog")) return;
    event.preventDefault();
    onClose();
  }
  return (
    <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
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
