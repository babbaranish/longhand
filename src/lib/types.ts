// The shared contract. Client and server both import from here: keep it free of runtime imports.

export const PROJECT_TYPES = ["novel", "novella", "short_story", "poetry", "screenplay", "essay"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_STATUSES = ["idea", "outlining", "drafting", "editing", "completed"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Bookcloth colours for spines. Each has --cloth-<name> and --cloth-<name>-ink tokens in globals.css. */
export const CLOTHS = ["bottle", "oxblood", "navy", "ochre", "plum", "slate"] as const;
export type Cloth = (typeof CLOTHS)[number];

export const SECTIONS = ["front", "body", "back"] as const;
export type Section = (typeof SECTIONS)[number];

/** part > chapter > scene in the body. "page" is a front or back matter page. Parts hold no text. */
export const NODE_KINDS = ["part", "chapter", "scene", "page"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const VERSION_KINDS = ["auto", "named", "before_restore", "before_replace"] as const;
export type VersionKind = (typeof VERSION_KINDS)[number];

export const ENTRY_KINDS = ["character", "note"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export type AssetMime = "image/webp";

export interface FrontMatter {
  author?: string;
  copyright?: string;
  dedication?: string;
  acknowledgements?: string;
}

/** Character fields. Notes leave this empty. */
export interface EntryData {
  age?: string;
  role?: string;
  appearance?: string;
  personality?: string;
  background?: string;
  motivation?: string;
  strengths?: string;
  weaknesses?: string;
  portraitAssetId?: string;
}

/** Dates are ISO strings everywhere outside the database layer. */
export interface Project {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  synopsis: string;
  type: ProjectType;
  genre: string;
  status: ProjectStatus;
  cloth: Cloth;
  targetWords: number | null;
  wordCount: number;
  coverAssetId: string | null;
  frontMatter: FrontMatter;
  lastOpenedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TreeNode {
  id: string;
  projectId: string;
  parentId: string | null;
  section: Section;
  kind: NodeKind;
  title: string;
  description: string;
  position: number;
  wordCount: number;
  updatedAt: string;
}

export interface DocumentState {
  nodeId: string;
  /** base64 of a full Yjs state update */
  state: string;
  revision: number;
  wordCount: number;
}

export interface SyncRequest {
  /** base64 Yjs update with everything the server has not confirmed; empty string to only pull */
  update: string;
  /** base64 Yjs state vector of the client after applying its own edits */
  stateVector: string;
  /** the writer's local date, YYYY-MM-DD, used for daily word counts */
  day: string;
}

export interface SyncResponse {
  /** base64 Yjs update holding what the client is missing */
  update: string;
  revision: number;
  wordCount: number;
  projectWordCount: number;
  /** The server is missing earlier edits. The browser must send its whole chapter before this counts as saved. */
  resend?: true;
}

export interface VersionInfo {
  id: string;
  nodeId: string;
  kind: VersionKind;
  name: string | null;
  wordCount: number;
  createdAt: string;
}

export interface Entry {
  id: string;
  projectId: string | null;
  kind: EntryKind;
  title: string;
  body: string;
  data: EntryData;
  tags: string[];
  pinned: boolean;
  nodeIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  url: string;
  width: number;
  height: number;
}

export interface SearchOptions {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
}

export interface SearchHit {
  nodeId: string;
  nodeTitle: string;
  count: number;
  /** up to 3 excerpts; [start, end) marks the match inside text */
  excerpts: { text: string; start: number; end: number }[];
}

export interface WritingStats {
  today: number;
  week: number;
  streak: number;
  /** last 14 local days, oldest first */
  days: { day: string; words: number }[];
}

export const EXPORT_FORMATS = ["docx", "pdf", "txt"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const EDITOR_FONTS = ["literata", "instrument", "system-serif", "typewriter"] as const;
export type EditorFont = (typeof EDITOR_FONTS)[number];

export const TOOL_PANELS = ["checks", "search", "versions", "characters", "comments", "notes", "goals"] as const;
export type ToolPanel = (typeof TOOL_PANELS)[number];

export const TOOLBAR_ITEMS = [
  "undo", "redo", "block", "bold", "italic", "underline", "strike",
  "align", "bulletList", "orderedList", "blockquote", "sceneBreak", "link", "image", "comment",
] as const;
export type ToolbarItem = (typeof TOOLBAR_ITEMS)[number];

export const SHORTCUT_ACTIONS = [
  "focusMode", "search", "newChapter", "saveVersion", "toggleChapters", "toggleTools", "sceneBreak", "comment", "checkWord",
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export interface Preferences {
  theme: Theme;
  editorFont: EditorFont;
  /** px, 14 to 28 */
  fontSize: number;
  /** 1.3 to 2.2 */
  lineHeight: number;
  /** characters per line, 50 to 90 */
  pageWidth: number;
  toolbar: ToolbarItem[];
  openPanel: ToolPanel | null;
  chaptersOpen: boolean;
  /** Tiptap key syntax, for example "Mod-Shift-f" */
  shortcuts: Record<ShortcutAction, string>;
  dailyGoal: number;
  dictionary: string[];
  ignoredRules: string[];
  /** underline spelling, grammar and repeated words without the checks panel */
  underlineChecks: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  editorFont: "literata",
  fontSize: 19,
  lineHeight: 1.7,
  pageWidth: 66,
  toolbar: [...TOOLBAR_ITEMS],
  openPanel: null,
  chaptersOpen: true,
  shortcuts: {
    focusMode: "Mod-Shift-f",
    search: "Mod-f",
    newChapter: "Mod-Alt-n",
    saveVersion: "Mod-s",
    toggleChapters: "Mod-Alt-[",
    toggleTools: "Mod-Alt-]",
    sceneBreak: "Mod-Enter",
    comment: "Mod-Alt-a",
    checkWord: "Mod-'",
  },
  dailyGoal: 500,
  dictionary: [],
  ignoredRules: [],
  underlineChecks: true,
};

/** Name of the Y.XmlFragment that holds a chapter's content. Never change: stored manuscripts depend on it. */
export const YJS_FIELD = "content";

export type ApiErrorCode =
  | "unauthorized" | "forbidden" | "not_found" | "invalid" | "too_large" | "rate_limited" | "conflict" | "server";

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
}
