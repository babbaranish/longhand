import { beforeAll, describe, expect, it } from "vitest";
import { createHarper } from "@/lib/checks/harper";
import { DIALECT_PAGE, FICTION_PAGE } from "./fiction";

let harper: Awaited<ReturnType<typeof createHarper>>;
beforeAll(async () => {
  harper = await createHarper();
});

const excerpts = async (text: string) => (await harper(text)).map((finding) => finding.excerpt);

describe("what it finds", () => {
  it("a misspelling, with suggestions and a gentle reason", async () => {
    const [found] = await harper("She recieved a letter.");
    expect(found).toMatchObject({ kind: "spelling", rule: "Spelling", start: 4, end: 12, excerpt: "recieved" });
    expect(found.suggestions[0]).toBe("received");
    expect(found.message).toMatch(/dictionary/);
  });

  it("counts positions the way the editor does, after emoji too", async () => {
    const text = "He saw 😀😀 teh lantern.";
    const [found] = await harper(text);
    expect(text.slice(found.start, found.end)).toBe("teh");
    expect(found.excerpt).toBe("teh");
  });

  it("a confused word", async () => {
    const [found] = await harper("I could of gone home.");
    expect(found).toMatchObject({ kind: "grammar", rule: "WordChoice", excerpt: "could of", suggestions: ["could have"] });
  });

  it("a small letter at the start of a sentence", async () => {
    expect(await excerpts("She left. the dog barked.")).toEqual(["the"]);
  });

  it("never reports the same doubled word as our own check", async () => {
    expect(await harper("He opened the the door.")).toEqual([]);
  });
});

describe("what it leaves alone", () => {
  it.each([
    ["a plain sentence with were", "They were good stairs."],
    ["British and American spelling", "The colour of the gray harbour. He realised the color was grey."],
    ["fragments", "Rain again. Nothing. Not a sound, either. Low, and long."],
    ["dropped letters in speech", "“Nothin’ doin’,” he said. “Ol’ Pete was blamin’ me, an’ I told ’em so.”"],
    ["straight apostrophes", `"Nothin' doin'," he said. "Ol' Pete was comin' to get 'em."`],
    ["old contractions", "“’Tis late,” she said. “’Twas always so. ’Course it was.”"],
    ["contractions on ordinary words", "“What’d I say? Them roads’ll be murder.”"],
    ["speech that breaks the rules", "“I says to her, we ain’t got no boats. Me and Danny was there.”"],
    ["a speech carried into the next paragraph", "“I went home. Then I slept."],
    ["words in another script, and decomposed accents", "“नमस्ते, हिन्दी में कहो,” she said at the cafe\u0301."],
    ["informal words", "“I’m gonna go. I dunno. Gimme that. Lemme see. S’pose so.”"],
  ])("%s", async (_, text) => {
    expect(await excerpts(text)).toEqual([]);
  });
});

it("raises few false alarms on a page of fiction", async () => {
  // The invented names are the only fair questions here.
  const names = /^(?:Maren|Tobias|Ines|Okafor)(?:’s)?$/;
  for (const page of [FICTION_PAGE, DIALECT_PAGE]) {
    const all = (await Promise.all(page.split("\n\n").map(harper))).flat();
    const alarms = all.filter((finding) => !names.test(finding.excerpt));
    expect(alarms.map(({ excerpt, message }) => `${excerpt}: ${message}`)).toEqual([]);
  }
});
