import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackupStep, choiceOf } from "@/components/backup/import-backup";
import { restoredText } from "@/components/backup/import-parts";
import type { ImportPreview } from "@/lib/types";

type Book = ImportPreview["books"][number];
const none = { drafts: 0, versions: 0, characters: 0, notes: 0, pictures: 0 };
const book = (title: string, more: Partial<Book> = {}): Book => ({
  sourceId: title, title, words: 1_200, chapters: 3, also: none, deleted: false, existing: null, ...more,
});
const here = (more: Partial<NonNullable<Book["existing"]>> = {}) => ({
  id: "x", title: "Here", words: 900, updatedAt: "2026-12-03T10:00:00.000Z", deleted: false, same: false, ...more,
});
const step = (books: Book[], more: Partial<ImportPreview> = {}) => {
  const preview = { id: "i", books, looseEntries: 0, looseGoals: 0, dictionaryWords: 0, settings: false, firstUse: false, exportedAt: "2026-12-20T10:00:00.000Z", ...more };
  const html = renderToStaticMarkup(<BackupStep preview={preview} busy={false} error={null} onAdd={() => {}} onBack={() => {}} onCancel={() => {}} />);
  /** The words beside every box that is ticked. */
  const chosen = [...html.matchAll(/<label[^>]*><input([^>]*)>(.*?)<\/label>/g)].filter(([, box]) => box.includes("checked")).map(([, , text]) => text.replace(/<[^>]+>/g, " ").trim().replace(/ +/g, " "));
  return { html, chosen, disabled: / disabled="">Add to shelf/.test(html) || /<button[^>]*disabled=""[^>]*>Add to shelf/.test(html) };
};

describe("BackupStep", () => {
  it("puts changed books back, leaves the same ones, and lists the deleted ones last and not ticked", () => {
    const { html, chosen } = step([
      book("Gone", { deleted: true }),
      book("Changed", { existing: here() }),
      book("Same", { existing: here({ same: true }) }),
      book("New", { also: { ...none, drafts: 3, versions: 1, pictures: 4 } }),
    ]);
    expect(chosen.map((text) => text.split(" ").slice(0, 4).join(" "))).toEqual(["Put my books back", "Replace The one in", "Skip This book is", "New 1,200 words, 3"]);
    expect(html).toContain("3 other drafts, 1 version, 4 pictures");
    expect(html.match(/Same as now/g)).toHaveLength(1);
    expect(html.indexOf(">Gone<")).toBeGreaterThan(html.indexOf(">New<"));
    expect(html).toContain("In Deleted when this backup was made");
  });

  it("sends the book that was shown along with a choice to replace it", () => {
    const shown = book("Road", { existing: here() });
    expect(choiceOf(shown, "replace")).toEqual({ sourceId: "Road", mode: "replace", existingId: "x" });
    expect(choiceOf(shown, "copy")).toEqual({ sourceId: "Road", mode: "copy" });
  });

  it("asks for all books at once only when some have changed", () => {
    expect(step([book("Same", { existing: here({ same: true }) }), book("New")]).html).not.toContain("Put my books back");
    expect(step([book("Changed", { existing: here() })]).chosen).toEqual([expect.stringMatching(/^Replace/)]);
  });

  it("says what a copy in Deleted holds", () => {
    expect(step([book("Road", { existing: here({ deleted: true }) })]).html).toContain("is in Deleted: 900 words, changed Dec 3, 2026. It stays there.");
  });

  it("ticks the settings only where no book was ever made", () => {
    expect(step([], { settings: true, firstUse: true }).chosen).toEqual([expect.stringMatching(/^Also bring back my settings/)]);
    expect(step([], { settings: true }).chosen).toEqual([]);
  });

  it("can add what is missing even when every book is the same", () => {
    const same = [book("Same", { existing: here({ same: true }) })];
    expect(step(same).disabled).toBe(true);
    const more = step(same, { dictionaryWords: 2, looseGoals: 1 });
    expect(more.disabled).toBe(false);
    expect(more.html).toContain("Not here yet, so added too: 1 goal for all books, 2 dictionary words.");
  });
});

describe("restoredText", () => {
  const text = (archived: boolean[], more = {}) =>
    restoredText({ books: archived.map((one) => ({ id: "", title: "", archived: one })), looseEntries: 0, looseGoals: 0, dictionaryWords: 0, settings: false, ...more });
  it.each([
    [text([false, false, false, true]), "3 books are on your shelf, 1 archived."],
    [text([false]), "1 book is on your shelf."],
    [text([true, true]), "2 books are archived."],
    [text([false], { looseEntries: 1, settings: true }), "1 book is on your shelf. Also added: 1 character or note, your settings."],
    [text([], { looseEntries: 12, looseGoals: 1, dictionaryWords: 3 }), "Added: 12 characters and notes, 1 goal, 3 dictionary words."],
    [text([]), "Everything in this file was here already."],
  ])("%s", (made, wanted) => expect(made).toBe(wanted));
});
