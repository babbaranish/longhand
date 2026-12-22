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

/**
 * Act or part > chapter > scene in the body. Acts are placed exactly like parts. "page" is a front or back matter page.
 * "plot" is a key plot point: it can sit at the top level of the body or in an act, part or chapter. It belongs to the
 * outline only, never to the book's text, the chapter list, search or exports.
 */
export const NODE_KINDS = ["act", "part", "chapter", "scene", "page", "plot"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];
/** The kinds that have drafts. The others never have a row in documents. */
export const TEXT_KINDS: readonly NodeKind[] = ["chapter", "scene", "page"];

export const NODE_STATUSES = ["planned", "drafting", "revising", "done"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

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

/** Character fields. Notes use only the category. */
export interface EntryData {
  age?: string;
  role?: string;
  appearance?: string;
  personality?: string;
  background?: string;
  motivation?: string;
  strengths?: string;
  weaknesses?: string;
  relationships?: string;
  development?: string;
  portraitAssetId?: string | null;
  /** Notes only. */
  category?: string;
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
  /** Live chapters, without scenes, pages or parts. */
  chapterCount: number;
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
  /** The summary in the outline. */
  description: string;
  /** Planning notes in the outline. */
  notes: string;
  /** null until the writer sets one: show "planned" without words and "drafting" with words. */
  status: NodeStatus | null;
  position: number;
  /** Words in the primary draft. */
  wordCount: number;
  /** The primary draft. null for kinds without text. */
  documentId: string | null;
  updatedAt: string;
}

export interface Draft {
  id: string;
  nodeId: string;
  name: string;
  /** The one that counts for the book, search and exports. Every chapter has exactly one. */
  isPrimary: boolean;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentState {
  /** The draft. Text, versions, browser copies and syncing are all per draft. */
  documentId: string;
  nodeId: string;
  /** base64 of a full Yjs state update */
  state: string;
  revision: number;
  wordCount: number;
  /** when the server last stored this draft */
  savedAt: string;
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
  /** words in this draft */
  wordCount: number;
  /** words in the whole book, counting primary drafts only */
  projectWordCount: number;
  /** when the server last stored this draft */
  savedAt: string;
  /** words written on the request's day, after this save */
  today: { project: number; all: number };
  /** This draft was deleted in another window. Its text is stored, but the writer must be told and offered to restore it. */
  deleted?: true;
  /** The server is missing earlier edits. The browser must send its whole chapter before this counts as saved. */
  resend?: true;
}

export interface VersionInfo {
  id: string;
  documentId: string;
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
  /** the primary draft, the one that was searched */
  documentId: string;
  nodeTitle: string;
  count: number;
  /** the first matches of the chapter, up to 3, in order; [start, end) marks the match inside text */
  excerpts: { text: string; start: number; end: number }[];
}

/** A manuscript's numbers, counted in the browser while typing with the rules in lib/words.ts. */
export interface TextStats {
  words: number;
  characters: number;
  paragraphs: number;
}

export const GOAL_KINDS = ["daily", "weekly", "monthly", "chapter", "book", "milestone"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/**
 * The daily goal for every book together is Preferences.dailyGoal, not a row: daily rows always name a book.
 * Whether a goal is active, paused, completed or overdue is worked out in lib/goals.ts and never stored.
 */
export interface Goal {
  id: string;
  /** null counts every book */
  projectId: string | null;
  /** chapter goals only */
  nodeId: string | null;
  kind: GoalKind;
  title: string;
  /**
   * A book goal's target is the book's own targetWords: the service reads and writes it there, so there is one number.
   * null on a book or chapter goal counts chapters marked done; null on a milestone means finished by hand.
   */
  targetWords: number | null;
  /** YYYY-MM-DD */
  dueOn: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const TRANSFER_KINDS = ["backup", "export"] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];
export const TRANSFER_STATUSES = ["running", "done", "failed"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export interface Transfer {
  id: string;
  /** null for the whole library */
  projectId: string | null;
  kind: TransferKind;
  status: TransferStatus;
  fileName: string;
  bytesTotal: number | null;
  bytesDone: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** made by itself, not by a press of the button */
  auto: boolean;
}

/** What a Longhand file holds, shown before anything is added. */
export interface ImportPreview {
  id: string;
  books: {
    /** the book's id in the file */
    sourceId: string;
    title: string;
    words: number;
    chapters: number;
    /** what else is in it. drafts are the ones beside the main draft of a chapter */
    also: { drafts: number; versions: number; characters: number; notes: number; pictures: number };
    /** it was in Deleted when the file was made */
    deleted: boolean;
    /** a book here that came from the same one, if there is one. same: nothing in the text, outline, notes or goals differs */
    existing: { id: string; title: string; words: number; updatedAt: string; deleted: boolean; same: boolean } | null;
  }[];
  /** notes and characters that belong to no book and are not here yet */
  looseEntries: number;
  /** goals for every book together that are not here yet */
  looseGoals: number;
  /** words of the personal dictionary that are not here yet */
  dictionaryWords: number;
  /** the file has settings that can be brought back */
  settings: boolean;
  /** no book was ever made here */
  firstUse: boolean;
  exportedAt: string;
}

/** "replace" adds the book from the file and moves the one that is here to Deleted. Nothing is ever overwritten. */
export type ImportMode = "copy" | "replace" | "skip";

export interface ImportChoices {
  /** existingId: the book the writer was shown as the one to replace. Nothing is added when it would be another one by now. */
  books: { sourceId: string; mode: ImportMode; existingId?: string }[];
  /** the notes, characters and goals that belong to no book */
  looseEntries: boolean;
  /** Settings of the file take the place of the ones here. Missing dictionary words are added either way. */
  settings?: boolean;
}

/** What an import added. */
export interface ImportResult {
  projectIds: string[];
  /** the same books in the same order, with the titles they got */
  books: { id: string; title: string; archived: boolean }[];
  looseEntries: number;
  looseGoals: number;
  dictionaryWords: number;
  settings: boolean;
  /** the theme that came with the settings */
  theme: Theme | null;
}

/** A book read from a Word, Markdown or text file in the browser. content is the editor's JSON. */
export interface ManuscriptImport {
  title: string;
  chapters: { title: string; content: unknown }[];
}

/** Hours between automatic backups: every 6 or 12 hours, once a day, once a week. */
export const AUTO_BACKUP_HOURS = [6, 12, 24, 168] as const;
export type AutoBackupHours = (typeof AUTO_BACKUP_HOURS)[number];

export interface DriveStatus {
  folderId: string;
  /** null until the writer has pasted the script's address */
  scriptUrl: string | null;
  checkedAt: string | null;
  lastBackupAt: string | null;
  /** null when automatic backup is off */
  autoHours: AutoBackupHours | null;
  /** null when automatic backup is off. In the past when one is due, also while nothing new was written to back up. */
  nextBackupAt: string | null;
}

export interface DriveFile {
  id: string;
  name: string;
  bytes: number;
  modifiedAt: string;
}

export interface WritingStats {
  today: number;
  week: number;
  /** since the first of the month */
  month: number;
  streak: number;
  /** last 14 local days, oldest first */
  days: { day: string; words: number }[];
}

export const EXPORT_FORMATS = ["docx", "pdf", "epub", "txt"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const EDITOR_FONTS = ["literata", "instrument", "system-serif", "typewriter"] as const;
export type EditorFont = (typeof EDITOR_FONTS)[number];

export const TOOL_PANELS = ["outline", "drafts", "checks", "search", "versions", "characters", "comments", "notes", "goals"] as const;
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
  /** words a day in every book together; 0 is off */
  dailyGoal: number;
  dailyGoalPaused: boolean;
  dictionary: string[];
  ignoredRules: string[];
  /** underline spelling, grammar and repeated words without the checks panel */
  underlineChecks: boolean;
  /** keep the line being written in the middle of the screen */
  typewriterScroll: boolean;
  /** hours between copies saved in the backup folder on this computer; 0 is off */
  folderBackupHours: 0 | AutoBackupHours;
}

/** GET and POST /api/backup-folder. POST saves a copy now. */
export interface FolderBackupStatus {
  /** false when no folder is joined to the app, or it can't be written to */
  ready: boolean;
  /** when the newest copy was saved */
  lastAt: string | null;
  lastBytes: number | null;
  /** the last try failed, and none has worked since */
  failed: boolean;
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
  dailyGoalPaused: false,
  dictionary: [],
  ignoredRules: [],
  underlineChecks: true,
  typewriterScroll: false,
  folderBackupHours: 0,
};

/** Name of the Y.XmlFragment that holds a chapter's content. Never change: stored manuscripts depend on it. */
export const YJS_FIELD = "content";

export type ApiErrorCode =
  | "unauthorized" | "forbidden" | "not_found" | "invalid" | "too_large" | "rate_limited" | "conflict" | "server";

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
}
