import { z } from "zod";
import { MAX_FILE_BYTES } from "@/lib/import-limits";
import { COMMENT_ID, MAX_COMMENT, MAX_QUOTE } from "@/lib/comments/comments";
import { GOAL_KINDS, NODE_KINDS, SECTIONS, VERSION_KINDS } from "@/lib/types";
import { day, draftUpdate, entryCreate, goalUpdate, nodeUpdate, projectCreate, uuid, versionCreate } from "@/lib/validation";
import { AppError } from "@/server/errors";

// A .longhand file is a zip: manifest.json, library.json, books/<id>/book.json, books/<id>/drafts/<draft id>.json and
// images/<id>.webp. Texts are the editor's JSON rather than Yjs, because JSON can be checked against the editor's schema.
// Raise VERSION when an older Longhand could no longer read what is written here.
export const FORMAT = "longhand";
export const VERSION = 1;

const MB = 1024 * 1024;
// The writer keeps to the same limits as the reader, so a file that was saved can always be added again.
export const MAX_ZIP = MAX_FILE_BYTES;
export const MAX_UNPACKED = 1024 * MB;
export const MAX_ENTRIES = 20_000;
export const MAX_JSON = 64 * MB;
export const MAX_IMAGE = 15 * MB;
/** Versions beyond this size go on in `<draft id>-2.json` and so on, so that no single entry gets too big to read. */
export const SPLIT_AT = 32 * MB;
/** The same for JSON of many small pieces, counted as json.ts does. */
export const SPLIT_AT_ITEMS = 1_000_000;
/** In all texts of a file together. Real text reaches MAX_UNPACKED first; a crafted file would take minutes to check. */
export const MAX_TOTAL_PIECES = 20_000_000;
export const MAX_COMMENTS = 20_000;

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
export const ENTRY_NAME = new RegExp(
  `^(?:library\\.json|images/${ID}\\.webp|books/${ID}/(?:book|drafts/${ID}(?:-\\d{1,3})?)\\.json)$`,
);
export const bookName = (bookId: string) => `books/${bookId}/book.json`;
export const draftName = (bookId: string, draftId: string, part = 1) =>
  `books/${bookId}/drafts/${draftId}${part > 1 ? `-${part}` : ""}.json`;
export const imageName = (imageId: string) => `images/${imageId}.webp`;

/** The file cannot be used, now or later. Nothing has been added. */
export class BadFile extends AppError {
  constructor(message = "This file is damaged or was not made by Longhand, so nothing was added.") {
    super("invalid", message);
  }
}

/** Cuts a text without leaving half an emoji. */
export const clip = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** Postgres can hold neither a null character nor half an emoji. */
export const cleanText = (text: string) => text.replaceAll("\0", "").replace(/\p{Cs}/gu, "\uFFFD");

// Postgres has no year 0.
const at = z.iso.datetime().refine((value) => value >= "0001").transform((value) => new Date(value));
const times = { createdAt: at, updatedAt: at };

export const manifestFile = z.strictObject({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.iso.datetime(),
  entries: z.record(z.string(), z.strictObject({ bytes: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) })),
});

const entry = entryCreate.omit({ projectId: true }).required().extend({ ...times, deletedAt: at.nullable() });
const goal = goalUpdate
  .pick({ title: true, targetWords: true, dueOn: true })
  .required()
  .extend({ ...times, kind: z.enum(GOAL_KINDS), nodeId: uuid.nullable(), pausedAt: at.nullable(), completedAt: at.nullable() });
const count = z.number().int().min(0).max(100_000_000);

export const bookFile = z.strictObject({
  project: projectCreate
    .required()
    .extend({ ...times, id: uuid, sourceId: uuid.nullable(), lastOpenedAt: at.nullable(), archivedAt: at.nullable(), deletedAt: at.nullable() }),
  nodes: z
    .array(
      nodeUpdate.omit({ deleted: true, was: true }).required().extend({
        ...times,
        id: uuid,
        parentId: uuid.nullable(),
        section: z.enum(SECTIONS),
        kind: z.enum(NODE_KINDS),
        position: z.number().int().min(0).max(1_000_000),
        deletedAt: at.nullable(),
      }),
    )
    .max(MAX_ENTRIES),
  entries: z.array(entry).max(MAX_ENTRIES),
  goals: z.array(goal).max(1_000),
  writingDays: z.array(z.strictObject({ day, added: count, removed: count })).max(100_000),
});
export type BookFile = z.output<typeof bookFile>;

export const libraryFile = z.strictObject({
  entries: z.array(entry).max(MAX_ENTRIES),
  goals: z.array(goal).max(1_000),
  /** Each one is checked as a change in Settings is, at the moment it is brought back. */
  preferences: z.record(z.string(), z.unknown()),
});
export type LibraryFile = z.output<typeof libraryFile>;

const commentDate = z.string().max(100).refine((value) => !Number.isNaN(Date.parse(value))).nullable();
const text = {
  /** The editor's JSON, checked apart against its schema. */
  content: z.unknown(),
  comments: z
    .array(
      z.strictObject({
        id: z.string().regex(COMMENT_ID),
        text: z.string().min(1).max(MAX_COMMENT),
        quote: z.string().max(MAX_QUOTE),
        createdAt: commentDate,
        resolvedAt: commentDate,
      }),
    )
    .max(MAX_COMMENTS),
};
/** Cleaned before it is checked, so that a name of nothing but null characters counts as empty. Records are cleaned as a whole. */
const cleaned = <T extends z.ZodType<string, string>>(name: T) => z.string().transform(cleanText).pipe(name);

const version = z.strictObject({
  ...text,
  kind: z.enum(VERSION_KINDS),
  name: cleaned(versionCreate.shape.name).nullable(),
  createdAt: at,
});
const versions = z.array(version).max(200_000);

export const draftFile = z.strictObject({
  ...text,
  ...times,
  nodeId: uuid,
  name: cleaned(draftUpdate.shape.name.unwrap()),
  isPrimary: z.boolean(),
  deletedAt: at.nullable(),
  versions,
});
export const moreVersionsFile = z.strictObject({ versions });
export type VersionRecord = z.output<typeof version>;
