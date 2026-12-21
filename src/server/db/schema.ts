import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  AssetMime,
  AutoBackupHours,
  Cloth,
  EntryData,
  EntryKind,
  FrontMatter,
  GoalKind,
  NodeKind,
  NodeStatus,
  Preferences,
  ProjectStatus,
  ProjectType,
  Section,
  TransferKind,
  TransferStatus,
  VersionKind,
} from "@/lib/types";
import { user } from "./auth-schema";

export * from "./auth-schema";

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
});

const at = (name: string) => timestamp(name, { withTimezone: true });
const ownerId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    title: text("title").notNull(),
    subtitle: text("subtitle").notNull().default(""),
    description: text("description").notNull().default(""),
    synopsis: text("synopsis").notNull().default(""),
    type: text("type").$type<ProjectType>().notNull().default("novel"),
    genre: text("genre").notNull().default(""),
    status: text("status").$type<ProjectStatus>().notNull().default("idea"),
    cloth: text("cloth").$type<Cloth>().notNull().default("bottle"),
    targetWords: integer("target_words"),
    wordCount: integer("word_count").notNull().default(0),
    coverAssetId: uuid("cover_asset_id").references((): AnyPgColumn => assets.id, {
      onDelete: "set null",
    }),
    frontMatter: jsonb("front_matter").$type<FrontMatter>().notNull().default({}),
    sourceId: uuid("source_id"),
    lastOpenedAt: at("last_opened_at"),
    archivedAt: at("archived_at"),
    deletedAt: at("deleted_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("projects_user_opened_idx").on(t.userId, t.lastOpenedAt)],
);

export const nodes = pgTable(
  "nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => nodes.id, {
      onDelete: "cascade",
    }),
    section: text("section").$type<Section>().notNull().default("body"),
    kind: text("kind").$type<NodeKind>().notNull(),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    notes: text("notes").notNull().default(""),
    status: text("status").$type<NodeStatus>(),
    position: integer("position").notNull(),
    wordCount: integer("word_count").notNull().default(0),
    deletedAt: at("deleted_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("nodes_project_order_idx").on(t.projectId, t.parentId, t.position),
    index("nodes_parent_idx").on(t.parentId),
  ],
);

/** The drafts of a chapter, scene or page. The first draft has the id of its node. */
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("First draft"),
    isPrimary: boolean("is_primary").notNull().default(false),
    state: bytea("state").notNull(),
    plainText: text("plain_text").notNull().default(""),
    wordCount: integer("word_count").notNull().default(0),
    revision: integer("revision").notNull().default(0),
    deletedAt: at("deleted_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("documents_node_idx").on(t.nodeId),
    uniqueIndex("documents_primary_unique").on(t.nodeId).where(sql`${t.isPrimary}`),
  ],
);

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    kind: text("kind").$type<VersionKind>().notNull(),
    name: text("name"),
    state: bytea("state").notNull(),
    wordCount: integer("word_count").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("versions_document_created_idx").on(t.documentId, t.createdAt)],
);

export const entries = pgTable(
  "entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<EntryKind>().notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    data: jsonb("data").$type<EntryData>().notNull().default({}),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    pinned: boolean("pinned").notNull().default(false),
    deletedAt: at("deleted_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("entries_user_kind_idx").on(t.userId, t.kind),
    index("entries_project_idx").on(t.projectId),
  ],
);

export const links = pgTable(
  "links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("links_entry_node_unique").on(t.entryId, t.nodeId),
    index("links_node_idx").on(t.nodeId),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    projectId: uuid("project_id").references((): AnyPgColumn => projects.id, {
      onDelete: "set null",
    }),
    mime: text("mime").$type<AssetMime>().notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("assets_project_idx").on(t.projectId)],
);

export const writingDays = pgTable(
  "writing_days",
  {
    userId: ownerId(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    wordsAdded: integer("words_added").notNull().default(0),
    wordsRemoved: integer("words_removed").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.day, t.projectId] }),
    index("writing_days_project_idx").on(t.projectId),
  ],
);

export const goals = pgTable(
  "goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    nodeId: uuid("node_id").references(() => nodes.id, { onDelete: "cascade" }),
    kind: text("kind").$type<GoalKind>().notNull(),
    title: text("title").notNull().default(""),
    targetWords: integer("target_words"),
    dueOn: date("due_on", { mode: "string" }),
    pausedAt: at("paused_at"),
    completedAt: at("completed_at"),
    deletedAt: at("deleted_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("goals_user_idx").on(t.userId),
    index("goals_project_idx").on(t.projectId),
    index("goals_node_idx").on(t.nodeId),
    uniqueIndex("goals_book_unique").on(t.projectId).where(sql`${t.kind} = 'book' and ${t.deletedAt} is null`),
  ],
);

/** The Google Drive folder a writer saves copies to. */
export const driveFolders = pgTable("drive_folders", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  folderId: text("folder_id").notNull(),
  scriptUrl: text("script_url"),
  secret: text("secret").notNull(),
  checkedAt: at("checked_at"),
  autoHours: integer("auto_hours").$type<AutoBackupHours>(),
  pendingFolderId: text("pending_folder_id"),
  pendingSecret: text("pending_secret"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: text("kind").$type<TransferKind>().notNull(),
    status: text("status").$type<TransferStatus>().notNull().default("running"),
    fileName: text("file_name").notNull(),
    driveFileId: text("drive_file_id"),
    bytesTotal: integer("bytes_total"),
    bytesDone: integer("bytes_done").notNull().default(0),
    error: text("error"),
    auto: boolean("auto").notNull().default(false),
    libraryState: text("library_state"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
    finishedAt: at("finished_at"),
  },
  (t) => [index("transfers_user_created_idx").on(t.userId, t.createdAt), index("transfers_project_idx").on(t.projectId)],
);

export const preferences = pgTable("preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<Partial<Preferences>>().notNull().default({}),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    codeHash: text("code_hash").notNull().unique(),
    usedAt: at("used_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);
