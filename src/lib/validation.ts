// As a namespace, so that the browser gets only the parts that are used.
import * as z from "zod";
import {
  CLOTHS, EDITOR_FONTS, ENTRY_KINDS, NODE_KINDS, PROJECT_STATUSES, PROJECT_TYPES, SECTIONS,
  SHORTCUT_ACTIONS, THEMES, TOOLBAR_ITEMS, TOOL_PANELS,
} from "./types";

// Zod otherwise tries eval to see if it may compile its checks, which the page's security policy reports.
z.config({ jitless: true });

const line = (max: number) => z.string().trim().max(max);
export const uuid = z.uuid();
export const day = z.iso.date();

const frontMatter = z.strictObject({
  author: line(200).optional(),
  copyright: line(5_000).optional(),
  dedication: line(5_000).optional(),
  acknowledgements: line(20_000).optional(),
});

const projectFields = {
  title: line(300).min(1, "needs at least one character"),
  subtitle: line(300),
  description: line(5_000),
  synopsis: line(50_000),
  type: z.enum(PROJECT_TYPES),
  genre: line(100),
  status: z.enum(PROJECT_STATUSES),
  cloth: z.enum(CLOTHS),
  targetWords: z.number().int().min(1).max(5_000_000).nullable(),
  coverAssetId: uuid.nullable(),
  frontMatter,
};
export const projectCreate = z.strictObject(projectFields).partial().required({ title: true });
export const projectUpdate = z
  .strictObject({ ...projectFields, archived: z.boolean(), deleted: z.boolean() })
  .partial();

export const nodeCreate = z.strictObject({
  projectId: uuid,
  parentId: uuid.nullable(),
  section: z.enum(SECTIONS),
  kind: z.enum(NODE_KINDS),
  title: line(300),
  index: z.number().int().min(0).max(10_000).optional(),
});
export const nodeUpdate = z
  .strictObject({ title: line(300), description: line(10_000), deleted: z.boolean() })
  .partial();
export const nodeMove = z.strictObject({
  parentId: uuid.nullable(),
  section: z.enum(SECTIONS),
  index: z.number().int().min(0).max(10_000),
});

const base64 = (maxBytes: number) =>
  z.string().max(Math.ceil((maxBytes * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]*={0,2}$/, "is not valid base64");
export const MAX_UPDATE_BYTES = 8 * 1024 * 1024;
export const syncRequest = z.strictObject({
  update: base64(MAX_UPDATE_BYTES),
  stateVector: base64(512 * 1024),
  day,
});
export const versionCreate = z.strictObject({ name: line(200).min(1, "needs a name") });

const entryData = z
  .strictObject({
    age: line(100), role: line(200), appearance: line(10_000), personality: line(10_000),
    background: line(20_000), motivation: line(10_000), strengths: line(10_000),
    weaknesses: line(10_000), portraitAssetId: uuid,
  })
  .partial();
const entryFields = {
  title: line(300),
  body: z.string().max(200_000),
  data: entryData,
  tags: z.array(line(50).min(1)).max(30),
  pinned: z.boolean(),
  nodeIds: z.array(uuid).max(500),
};
export const entryCreate = z
  .strictObject({ ...entryFields, kind: z.enum(ENTRY_KINDS), projectId: uuid.nullable() })
  .partial()
  .required({ kind: true, projectId: true });
export const entryUpdate = z
  .strictObject({
    ...entryFields,
    deleted: z.boolean(),
    /** updatedAt of the copy these edits were made to. If the saved text has moved on since, the server keeps both. */
    basedOn: z.iso.datetime(),
  })
  .partial();

const searchFields = {
  query: z.string().min(1).max(200),
  matchCase: z.boolean(),
  wholeWord: z.boolean(),
};
export const searchRequest = z.strictObject(searchFields);
export const replaceRequest = z.strictObject({
  ...searchFields,
  replacement: z.string().max(2_000),
  nodeIds: z.array(uuid).min(1).max(2_000),
  day,
});

export const preferencesUpdate = z
  .strictObject({
    theme: z.enum(THEMES),
    editorFont: z.enum(EDITOR_FONTS),
    fontSize: z.number().min(14).max(28),
    lineHeight: z.number().min(1.3).max(2.2),
    pageWidth: z.number().int().min(50).max(90),
    toolbar: z.array(z.enum(TOOLBAR_ITEMS)).max(TOOLBAR_ITEMS.length),
    openPanel: z.enum(TOOL_PANELS).nullable(),
    chaptersOpen: z.boolean(),
    shortcuts: z.record(z.enum(SHORTCUT_ACTIONS), line(40).min(1)),
    dailyGoal: z.number().int().min(0).max(100_000),
    dictionary: z.array(line(100).min(1)).max(10_000),
    ignoredRules: z.array(line(100).min(1)).max(1_000),
    underlineChecks: z.boolean(),
  })
  .partial();
