import { describe, expect, it } from "vitest";
import { choiceOf, GROUP_LABELS, groupOf, lastEdited, STATUS_CHOICES, statusLabel } from "@/components/shelf/format";
import { findBooks, genresOf, inGroup, libraryUrl, readQuery, undoOf, type LibraryQuery } from "@/components/shelf/library-query";
import { PROJECT_STATUSES, type Project } from "@/lib/types";

const at = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();
const book = (title: string, over: Partial<Project> = {}): Project => ({
  id: title, title, subtitle: "", description: "", synopsis: "", type: "novel", genre: "", status: "drafting",
  cloth: "navy", targetWords: null, wordCount: 0, coverAssetId: null, frontMatter: {}, chapterCount: 1,
  lastOpenedAt: null, archivedAt: null, deletedAt: null, createdAt: at(1), updatedAt: at(1), ...over,
});
const everything: LibraryQuery = { view: "all", q: "", genre: "", sort: "opened" };
const titles = (books: Project[], over: Partial<LibraryQuery>) => findBooks(books, { ...everything, ...over }).map((b) => b.title);

describe("groups", () => {
  it("shows both early statuses as Planning, and stores outlining when it is chosen", () => {
    expect(statusLabel("idea")).toBe("Planning");
    expect(statusLabel("outlining")).toBe("Planning");
    expect(choiceOf("idea")).toBe("outlining");
    for (const status of PROJECT_STATUSES) expect(STATUS_CHOICES).toContain(choiceOf(status));
    expect(STATUS_CHOICES.map(statusLabel)).toEqual(["Planning", "Drafting", "Editing", "Completed"]);
  });

  it("puts each book in one group beside All, which leaves out archived and deleted books", () => {
    const books = [
      ...PROJECT_STATUSES.map((status) => book(status, { status })),
      book("away", { archivedAt: at(2) }),
      book("both", { archivedAt: at(2), deletedAt: at(3) }),
    ];
    const groups = Object.keys(GROUP_LABELS).filter((g) => g !== "all") as (keyof typeof GROUP_LABELS)[];
    for (const b of books) expect(groups.filter((g) => inGroup(b, g))).toEqual([groupOf(b)]);
    expect(titles(books, {})).toHaveLength(PROJECT_STATUSES.length);
    expect(titles(books, { view: "planning" })).toEqual(["idea", "outlining"]);
    expect(titles(books, { view: "archived" })).toEqual(["away"]);
    expect(titles(books, { view: "deleted" })).toEqual(["both"]);
  });
});

describe("finding books", () => {
  it("searches every text of a book, whatever the capitals", () => {
    for (const field of ["title", "subtitle", "description", "genre", "synopsis"] as const) {
      expect(titles([book("a", { [field]: "The Salt Road" }), book("b")], { q: " sALT " }), field).toHaveLength(1);
    }
  });

  it("offers each genre once and filters by it", () => {
    const books = [book("a", { genre: "Fantasy" }), book("b", { genre: " fantasy" }), book("c", { genre: "Crime" }), book("d")];
    expect(genresOf(books)).toEqual(["Crime", "Fantasy"]);
    expect(titles(books, { genre: "Fantasy" })).toEqual(["a", "b"]);
  });

  it("sorts by each order", () => {
    const books = [
      book("Part 10", { wordCount: 900, targetWords: 1_000, createdAt: at(1), updatedAt: at(9) }),
      book("Part 2", { wordCount: 5_000, createdAt: at(3), updatedAt: at(4) }),
      book("Part 1", { wordCount: 2_000, targetWords: 80_000, createdAt: at(2), updatedAt: at(5), lastOpenedAt: at(8) }),
    ];
    expect(titles(books, { sort: "title" })).toEqual(["Part 1", "Part 2", "Part 10"]);
    expect(titles(books, { sort: "words" })).toEqual(["Part 2", "Part 1", "Part 10"]);
    expect(titles(books, { sort: "progress" })).toEqual(["Part 10", "Part 1", "Part 2"]);
    expect(titles(books, { sort: "edited" })).toEqual(["Part 10", "Part 1", "Part 2"]);
    expect(titles(books, { sort: "created" })).toEqual(["Part 2", "Part 1", "Part 10"]);
    expect(titles(books, { sort: "opened" })).toEqual(["Part 1", "Part 2", "Part 10"]);
  });

  it("keeps all of 500 books", () => {
    expect(titles(Array.from({ length: 500 }, (_, i) => book(`Book ${i}`)), {})).toHaveLength(500);
  });
});

describe("the address", () => {
  it("brings back what was chosen, and leaves out what is usual", () => {
    const query: LibraryQuery = { view: "drafting", q: "salt & sea", genre: "Crime", sort: "progress" };
    const url = libraryUrl(query, "?book=1");
    expect(url).toContain("book=1");
    expect(readQuery(new URLSearchParams(url.slice(2)))).toEqual(query);
    expect(libraryUrl(everything, url.slice(1))).toBe("/?book=1");
    expect(libraryUrl(everything)).toBe("/");
  });
  it("ignores values it does not know", () => {
    expect(readQuery(new URLSearchParams("view=constructor&sort=toString"))).toEqual(everything);
  });
});

it("undoes each change", () => {
  expect(undoOf(book("a", { status: "idea" }), { status: "editing" })).toEqual({ status: "idea" });
  expect(undoOf(book("a"), { archived: true })).toEqual({ archived: false });
  expect(undoOf(book("a"), { deleted: true })).toEqual({ deleted: false });
});

it("says when a book was last edited", () => {
  const now = Date.parse(at(20));
  const ago = (minutes: number) => lastEdited(new Date(now - minutes * 60_000).toISOString(), now);
  expect(ago(-1)).toBe("Edited just now");
  expect(ago(1)).toBe("Edited 1 minute ago");
  expect(ago(120)).toBe("Edited 2 hours ago");
  expect(ago(3 * 24 * 60)).toBe("Edited 3 days ago");
  expect(ago(10 * 24 * 60)).toMatch(/^Edited \d+ January 2026$/);
});
