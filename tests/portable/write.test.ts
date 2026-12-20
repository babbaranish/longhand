import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@/server/db";
import { documents, documentVersions, nodes, projects, user } from "@/server/db/schema";
import { toPlainText } from "@/server/manuscript/yjs";
import { Backup } from "@/server/portable/read";
import { toState } from "@/server/portable/text";
import { buildBackup } from "@/server/portable/write";
import { docOf, lists, longDoc, paragraph, quotes, storedState } from "./pack";

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
const url = process.env.TEST_DATABASE_URL;
const userId = randomUUID();
let folder: string;

beforeAll(async () => {
  if (!url) return;
  folder = await mkdtemp(join(tmpdir(), "longhand-write-"));
  process.env.DATA_DIR = folder;
  await db().insert(user).values({ id: userId, name: "Writer", email: `${userId}@test.invalid` });
});
afterAll(async () => {
  if (!url) return;
  await db().delete(user).where(eq(user.id, userId));
  await rm(folder, { recursive: true, force: true });
});

it.skipIf(!url)("writes a book that can be read again, however deep or long its texts are", { timeout: 60_000 }, async () => {
  const [book] = await db().insert(projects).values({ userId, title: "Extreme" }).returning();
  const [node] = await db().insert(nodes).values({ projectId: book.id, kind: "chapter", position: 0 }).returning();
  const state = storedState(docOf(quotes(120, paragraph("deep quote")), lists(60, paragraph("deep list"))));
  await db().insert(documents).values({ id: node.id, nodeId: node.id, isPrimary: true, state });
  // Short lines: few bytes, but together more pieces than one entry may hold.
  const lines = storedState(longDoc(120_000, (i) => paragraph(`w${i}`)));
  for (let i = 0; i < 4; i++) await db().insert(documentVersions).values({ documentId: node.id, kind: "auto", state: lines, wordCount: 120_000 });

  const { path } = await buildBackup(userId, { projectId: book.id });
  const backup = await Backup.open(path);
  const words = (text: Uint8Array) => toPlainText(text).split(/\s+/).join(" ");
  const texts: string[] = [];
  for await (const draft of backup.drafts(await backup.book(book.id), () => undefined)) {
    texts.push(words(toState(draft.text, [])));
    for await (const version of draft.versions) texts.push(words(toState(version.text, [])));
  }
  await backup.close();
  expect(texts[0]).toBe(words(state));
  expect(texts.slice(1).map((text) => text === words(lines))).toEqual([true, true, true, true]);
});
