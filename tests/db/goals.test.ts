import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { goals, nodes, projects, user, writingDays } from "@/server/db/schema";
import { createGoal, ensureBookGoal, listGoals, updateGoal } from "@/server/services/goals";
import { getStats } from "@/server/services/stats";
import { localDay } from "@/lib/words";

// Runs only against a disposable database. Set TEST_DATABASE_URL to opt in.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("goals", () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  let book: string;

  // Straight into the tables, so these tests do not depend on how books and chapters are made.
  const addBook = async (userId = owner, targetWords: number | null = null) =>
    (await db().insert(projects).values({ userId, title: "Book", targetWords }).returning())[0].id;
  const addNode = async (kind: "act" | "part" | "chapter" | "scene" | "page" | "plot", projectId = book) =>
    (await db().insert(nodes).values({ projectId, kind, position: 0, section: kind === "page" ? "front" : "body" }).returning())[0].id;
  const target = async (id = book) => (await db().select().from(projects).where(eq(projects.id, id)))[0].targetWords;
  const ensure = (id = book) => db().transaction((tx) => ensureBookGoal(tx, owner, id));

  beforeAll(async () => {
    await db().insert(user).values([
      { id: owner, name: "Owner", email: `${owner}@test.invalid` },
      { id: stranger, name: "Stranger", email: `${stranger}@test.invalid` },
    ]);
  });
  beforeEach(async () => {
    await db().delete(goals).where(eq(goals.userId, owner));
    book = await addBook();
  });
  afterAll(async () => {
    await db().delete(user).where(inArray(user.id, [owner, stranger]));
  });

  it("lists a book's goals with the ones for every book, and never another writer's", async () => {
    const other = await addBook();
    const daily = await createGoal(owner, { kind: "daily", projectId: book, targetWords: 300 });
    const weekly = await createGoal(owner, { kind: "weekly", targetWords: 2_000 });
    const elsewhere = await createGoal(owner, { kind: "milestone", projectId: other, title: "Half way" });
    expect(daily).not.toHaveProperty("userId");
    expect((await listGoals(owner, book)).map((g) => g.id)).toEqual([daily.id, weekly.id]);
    expect((await listGoals(owner, null)).map((g) => g.id)).toEqual([daily.id, weekly.id, elsewhere.id]);
    expect(await listGoals(stranger, book)).toEqual([]);
  });

  it("refuses books, chapters and goals that are not the writer's", async () => {
    const theirs = await addBook(stranger);
    const theirChapter = await addNode("chapter", theirs);
    await expect(createGoal(owner, { kind: "daily", projectId: theirs, targetWords: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(createGoal(owner, { kind: "book", projectId: theirs, targetWords: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(createGoal(owner, { kind: "chapter", nodeId: theirChapter })).rejects.toMatchObject({ code: "not_found" });
    expect(await target(theirs)).toBeNull();
    const mine = await createGoal(owner, { kind: "book", projectId: book, targetWords: 10 });
    await expect(updateGoal(stranger, mine.id, { targetWords: 20 })).rejects.toMatchObject({ code: "not_found" });
    await expect(updateGoal(stranger, mine.id, { deleted: true })).rejects.toMatchObject({ code: "not_found" });
    expect(await target()).toBe(10);
  });

  it("takes the book of a chapter goal from the chapter, and only chapters and scenes", async () => {
    const chapter = await addNode("chapter");
    expect(await createGoal(owner, { kind: "chapter", nodeId: chapter })).toMatchObject({ projectId: book, nodeId: chapter, targetWords: null });
    expect(await createGoal(owner, { kind: "chapter", nodeId: await addNode("scene"), targetWords: 900 })).toMatchObject({ targetWords: 900 });
    await expect(createGoal(owner, { kind: "chapter", nodeId: chapter, projectId: await addBook() })).rejects.toMatchObject({ code: "invalid" });
    for (const kind of ["act", "part", "page", "plot"] as const) {
      await expect(createGoal(owner, { kind: "chapter", nodeId: await addNode(kind) })).rejects.toMatchObject({ code: "invalid" });
    }
    await db().update(nodes).set({ deletedAt: new Date() }).where(eq(nodes.id, chapter));
    await expect(createGoal(owner, { kind: "chapter", nodeId: chapter })).rejects.toMatchObject({ code: "not_found" });
  });

  it("hides the goals of deleted chapters and books until they are back", async () => {
    const chapter = await addNode("chapter");
    const goal = await createGoal(owner, { kind: "chapter", nodeId: chapter });
    const everywhere = await createGoal(owner, { kind: "monthly", targetWords: 5 });
    const ids = async () => (await listGoals(owner, null)).map((g) => g.id);

    await db().update(nodes).set({ deletedAt: new Date() }).where(eq(nodes.id, chapter));
    expect(await ids()).toEqual([everywhere.id]);
    await expect(updateGoal(owner, goal.id, { completed: true })).rejects.toMatchObject({ code: "not_found" });
    await db().update(nodes).set({ deletedAt: null }).where(eq(nodes.id, chapter));
    expect(await ids()).toEqual([goal.id, everywhere.id]);
    await db().update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, book));
    expect(await ids()).toEqual([everywhere.id]);
  });

  it("refuses a due date that is over, by the writer's own day, but not one the goal already has", async () => {
    const day = (n: number) => localDay(new Date(Date.now() + n * 86_400_000));
    const milestone = (dueOn: string) => ({ kind: "milestone" as const, projectId: book, title: "Send it", dueOn });
    const past = { code: "invalid", message: "Choose today or a later day." };
    await expect(createGoal(owner, milestone(day(-1)), day(0))).rejects.toMatchObject(past);
    await expect(createGoal(owner, milestone("2020-01-01"))).rejects.toMatchObject(past);
    // West of the server it can still be yesterday.
    const goal = await createGoal(owner, milestone(day(-1)), day(-1));
    expect(await updateGoal(owner, goal.id, { title: "Sent", dueOn: day(-1) }, day(0))).toMatchObject({ title: "Sent", dueOn: day(-1) });
    await expect(updateGoal(owner, goal.id, { dueOn: day(-2) }, day(0))).rejects.toMatchObject(past);
    expect((await updateGoal(owner, goal.id, { dueOn: day(0) }, day(0))).dueOn).toBe(day(0));
  });

  it("keeps a book goal's number on the book only", async () => {
    const goal = await createGoal(owner, { kind: "book", projectId: book, targetWords: 80_000, dueOn: "2027-06-01" });
    expect(goal).toMatchObject({ targetWords: 80_000, dueOn: "2027-06-01" });
    expect(await target()).toBe(80_000);
    await db().update(projects).set({ targetWords: 90_000 }).where(eq(projects.id, book));
    expect((await listGoals(owner, book))[0].targetWords).toBe(90_000);
    // Another field leaves the number alone.
    expect(await updateGoal(owner, goal.id, { dueOn: null })).toMatchObject({ targetWords: 90_000, dueOn: null });
    expect((await updateGoal(owner, goal.id, { targetWords: 70_000 })).targetWords).toBe(70_000);
    expect(await target()).toBe(70_000);
    expect((await db().select().from(goals).where(eq(goals.id, goal.id)))[0].targetWords).toBeNull();
    await expect(createGoal(owner, { kind: "book", projectId: book })).rejects.toMatchObject({ code: "conflict" });
    expect(await target()).toBe(70_000);
  });

  it("clears the book's target when its goal is deleted, and takes both back", async () => {
    const goal = await createGoal(owner, { kind: "book", projectId: book, targetWords: 500 });
    await updateGoal(owner, goal.id, { deleted: true });
    expect(await target()).toBeNull();
    expect(await listGoals(owner, book)).toEqual([]);
    await expect(updateGoal(owner, goal.id, { title: "x" })).rejects.toMatchObject({ code: "not_found" });

    expect(await updateGoal(owner, goal.id, { deleted: false, targetWords: 500 })).toMatchObject({ targetWords: 500 });
    expect(await target()).toBe(500);

    await updateGoal(owner, goal.id, { deleted: true });
    await createGoal(owner, { kind: "book", projectId: book, targetWords: 600 });
    // The same delete sent again must not touch the new goal, and the old one has no room.
    await updateGoal(owner, goal.id, { deleted: true });
    await expect(updateGoal(owner, goal.id, { deleted: false, targetWords: 500 })).rejects.toMatchObject({ code: "conflict" });
    expect(await target()).toBe(600);
  });

  it("gives a book one goal, however often it is asked", async () => {
    await Promise.all([ensure(), ensure(), ensure()]);
    const [goal, ...more] = await listGoals(owner, book);
    expect(more).toEqual([]);
    await updateGoal(owner, goal.id, { deleted: true });
    await ensure();
    expect(await listGoals(owner, book)).toHaveLength(1);
  });

  it("completes once, ends a pause with it, and reopens as active", async () => {
    const { id } = await createGoal(owner, { kind: "milestone", projectId: book, title: "First kiss" });
    const paused = await updateGoal(owner, id, { paused: true });
    expect(paused.pausedAt).not.toBeNull();
    expect((await updateGoal(owner, id, { paused: true })).pausedAt).toBe(paused.pausedAt);
    const done = await updateGoal(owner, id, { completed: true });
    expect(done.pausedAt).toBeNull();
    expect((await updateGoal(owner, id, { completed: true })).completedAt).toBe(done.completedAt);
    expect(await updateGoal(owner, id, { completed: false })).toMatchObject({ completedAt: null, pausedAt: null });
  });

  it("refuses changes that do not fit the kind of goal", async () => {
    const daily = await createGoal(owner, { kind: "daily", projectId: book, targetWords: 300 });
    await expect(updateGoal(owner, daily.id, { targetWords: null })).rejects.toMatchObject({ code: "invalid" });
    await expect(updateGoal(owner, daily.id, { dueOn: "2027-01-01" })).rejects.toMatchObject({ code: "invalid" });
    const milestone = await createGoal(owner, { kind: "milestone", title: "Rest" });
    await expect(updateGoal(owner, milestone.id, { title: "" })).rejects.toMatchObject({ code: "invalid" });
    await expect(updateGoal(owner, milestone.id, { targetWords: 5 })).rejects.toMatchObject({ code: "invalid" });
  });

  it("stops at 200 goals, also for two requests at once and for bringing one back", async () => {
    const gone = await createGoal(owner, { kind: "weekly", targetWords: 1 });
    await updateGoal(owner, gone.id, { deleted: true });
    await db().insert(goals).values(Array.from({ length: 199 }, () => ({ userId: owner, kind: "weekly" as const, targetWords: 1 })));
    const two = await Promise.allSettled([1, 2].map(() => createGoal(owner, { kind: "weekly", targetWords: 1 })));
    expect(two.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(updateGoal(owner, gone.id, { deleted: false })).rejects.toMatchObject({ code: "invalid" });
  });

  it("adds up the day, week and month for one book and for all", async () => {
    const other = await addBook();
    const on = (projectId: string, day: string, wordsAdded: number) => ({ userId: owner, projectId, day, wordsAdded });
    await db().insert(writingDays).values([
      on(book, "2026-12-20", 10), on(book, "2026-12-14", 20), on(book, "2026-12-13", 40), on(book, "2026-11-30", 80),
      on(book, "2026-12-21", 999), on(other, "2026-12-20", 5), on(other, "2026-12-01", 7),
    ]);
    const one = await getStats(owner, { projectId: book, today: "2026-12-20" });
    expect(one).toMatchObject({ today: 10, week: 30, month: 70, streak: 1 });
    expect(one.days).toHaveLength(14);
    const all = await getStats(owner, { projectId: null, today: "2026-12-20", days: 366 });
    expect(all).toMatchObject({ today: 15, week: 35, month: 82 });
    expect(all.days).toHaveLength(366);
    expect(all.days.at(-21)).toEqual({ day: "2026-11-30", words: 80 });
    expect(await getStats(stranger, { projectId: book, today: "2026-12-20" })).toMatchObject({ today: 0, month: 0 });
  });
});
