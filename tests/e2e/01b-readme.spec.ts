import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { Draft, NodeStatus } from "@/lib/types";
import { localDay } from "@/lib/words";
import { expect, test, type Api } from "./fixtures";
import { download } from "./files";
import { manuscript, openBook, openTool, savedStatus } from "./workspace";

// README_IMAGES can also name another folder, to look at the pictures before replacing any.
const IMAGES = process.env.README_IMAGES === "1" ? "docs/images" : (process.env.README_IMAGES ?? "");
const YESTERDAY = localDay(new Date(Date.now() - 24 * 60 * 60_000));
const OPENING = [
  "The bell for low water had already rung when Odile found the second key.",
  "It was lying in the flour. She had put her hand in for the scoop and closed it on something cold, and for a moment she only stood there, white to the wrist, listening to the gulls argue on the roof. Nobody kept keys in flour. Nobody in this house had kept anything from her at all, or so she had believed until a little after six that morning.",
  "She wiped it on her apron. It was longer than the first, and older, and somebody had tied a scrap of blue thread through the bow.",
  "“You’re letting the heat out,” said her uncle from the stairs.",
  "“The door’s shut.”",
  "“Then it must be you.” He came down one step at a time, the way he did on the days his knee told him about the weather, and stopped on the last of them. He was looking at her hand. He looked at it for as long as it takes a kettle to decide, and then he looked at the window instead, where the causeway was coming up out of the sea like the back of some patient animal.",
  "“Four hours,” he said. “If you were thinking of walking over.”",
  "She had not been thinking of it. She was now. The lamp house stood at the far end with its shutters closed, as it had stood every day of her life, and she had been told so often that there was nothing in it that she had never once asked who had bothered to lock it.",
  "“What does it open?” she said.",
  "“Breakfast,” said her uncle, and reached past her for the bread.",
];
const LATER = [
  "The causeway was longer than it looked from the kitchen. It always had been. The stones were set for a cart, not for a person, and after the first half mile her legs began to count them without being asked.",
  "Behind her the village had gone the colour of slate. Somebody had lit a lamp too early, and she was grateful to them, whoever they were, for being wrong about the time.",
  "She tried the first key because it was the one she knew. It turned a little way and stopped, politely, like a guest who has come to the wrong house.",
];
const filler = (words: number) => {
  const out: string[] = [];
  for (let count = 0, i = 0; count < words; i++) {
    const next = [...LATER, ...OPENING.slice(1)][i % (LATER.length + OPENING.length - 1)];
    out.push(next);
    count += next.split(" ").length;
  }
  return out;
};

async function novel(api: Api) {
  const { id } = await api.createBook("The Lamp House", {
    subtitle: "A Novel in Two Tides", genre: "Mystery", status: "drafting", targetWords: 20_000, cloth: "bottle",
    synopsis: "Odile finds a key to a house that everyone agrees is empty. She has four hours before the sea comes back.",
    frontMatter: { author: "A. N. Author", dedication: "For whoever left the light on." },
  });
  const [first] = await api.tree(id);
  const low = await api.addNode(id, { kind: "act", title: "Low Water" });
  const high = await api.addNode(id, { kind: "act", title: "High Water" });
  const nodes: Record<string, string> = {};
  const add = async (kind: "chapter" | "scene", parentId: string, title: string, status: NodeStatus, words: number) => {
    const { id: node } = await api.addNode(id, { kind, title, parentId });
    await api.call("PATCH", `/api/nodes/${node}`, { status });
    // Only the opening counts as written today.
    if (!words) await api.write(node, OPENING);
    await api.write(node, words ? filler(words) : [...LATER, ...filler(1_200)], YESTERDAY);
    nodes[title] = node;
    return node;
  };
  const opening = await add("chapter", low.id, "The Second Key", "revising", 0);
  const hours = await add("chapter", low.id, "Four Hours", "done", 1_900);
  await add("scene", hours, "The boat under the wall", "done", 700);
  await add("scene", hours, "Two keys, one door", "done", 600);
  await add("chapter", low.id, "What the Shutters Kept", "done", 1_700);
  const cup = await add("chapter", high.id, "A Cup Still Warm", "revising", 2_300);
  await add("scene", cup, "Thirty-one steps", "revising", 900);
  await add("chapter", high.id, "The Keeper’s Arithmetic", "drafting", 2_100);
  await add("chapter", high.id, "Back Before the Bell", "drafting", 900);
  await api.call("PATCH", `/api/nodes/${first.id}`, { deleted: true });

  const draft = await api.call<Draft>("POST", `/api/nodes/${opening}/drafts`, { name: "Her uncle tells it" });
  await api.write(draft.id, LATER, YESTERDAY);
  await api.call("POST", "/api/goals", { projectId: id, kind: "monthly", targetWords: 20_000 });
  await api.call("POST", "/api/goals", { projectId: id, kind: "chapter", nodeId: nodes["Back Before the Bell"], targetWords: 2_500 });
  await api.call("PATCH", "/api/preferences", { dailyGoal: 500, dictionary: ["Odile"] });
  return { id, opening };
}

async function remark(page: Page, paragraph: string, words: number, text: string) {
  await manuscript(page).locator("p", { hasText: paragraph }).first().click({ position: { x: 4, y: 12 } });
  await page.waitForTimeout(200);
  await page.keyboard.press("Home");
  for (let i = 0; i < words; i++) await page.keyboard.press("Alt+Shift+ArrowRight");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Alt+a");
  await page.getByLabel("New comment").fill(text);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("list", { name: "Comments", exact: true }).getByText(text)).toBeVisible();
}

/** Page of a PDF as a picture, drawn by macOS itself. */
function pdfPage(pdf: string, holds: string, png: string) {
  const script = `ObjC.import("Quartz"); ObjC.import("AppKit"); function run(argv) {
    const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
    for (let i = 0; i < pdf.pageCount; i++) {
      const page = pdf.pageAtIndex(i);
      if (!(ObjC.unwrap(page.string) || "").includes(argv[1])) continue;
      const size = page.boundsForBox(0).size, scale = 1400 / size.height;
      const picture = page.thumbnailOfSizeForBox($.NSMakeSize(size.width * scale, 1400), 0);
      const bitmap = $.NSBitmapImageRep.imageRepWithData(picture.TIFFRepresentation);
      bitmap.representationUsingTypeProperties(4, $()).writeToFileAtomically(argv[2], true);
      return "page " + (i + 1) + " of " + pdf.pageCount;
    }
    throw new Error("No page holds that text."); }`;
  return execFileSync("osascript", ["-l", "JavaScript", "-e", script, pdf, holds, png], { encoding: "utf8" }).trim();
}

test.describe("pictures for the README", () => {
  test.skip(!process.env.README_IMAGES, "Run with README_IMAGES=1 to take these again.");
  test.use({ deviceScaleFactor: 2, colorScheme: "light" });

  test("workspace, shelf and an exported page", async ({ page, api }) => {
    test.setTimeout(180_000);
    mkdirSync(IMAGES, { recursive: true });
    for (const [title, cloth, words, target, status] of [
      ["Letters to a Clockmaker", "oxblood", 6_200, 8_000, "editing"], ["Nine Winters of Salt", "navy", 11_000, 30_000, "drafting"],
      ["The Orchard Ledger", "ochre", 3_100, 12_000, "drafting"], ["Small Hours", "plum", 1_300, null, "outlining"],
      ["An Inventory of Fog", "slate", 400, 40_000, "idea"], ["The Understudy’s Winter", "bottle", 8_400, 8_000, "completed"],
      ["Salt for the Wedding", "oxblood", 1_900, 9_000, "outlining"], ["Tin Roof Almanac", "slate", 4_700, 6_000, "editing"],
    ] as const) {
      const book = await api.createBook(title, { cloth, targetWords: target, status });
      await api.write((await api.tree(book.id))[0].id, filler(words), YESTERDAY);
    }
    const { id, opening } = await novel(api);
    await openBook(page, id, opening);
    await remark(page, "It was lying in the flour", 6, "Plant the flour earlier, so this is not the first we hear of it.");
    await remark(page, "She wiped it on her apron", 6, "Blue thread again in chapter 4. Same knot?");
    await expect(savedStatus(page)).toBeVisible();
    const settle = async () => {
      await manuscript(page).evaluate((element) => element.blur());
      await page.mouse.move(1_300, 890);
      await page.locator("#page").evaluate((element) => element.scrollTo(0, 0));
      await page.waitForTimeout(600);
    };
    await settle();
    await page.screenshot({ path: `${IMAGES}/workspace-light.png`, animations: "disabled" });
    await openTool(page, "Goals");
    await page.emulateMedia({ colorScheme: "dark" });
    await settle();
    await page.screenshot({ path: `${IMAGES}/workspace-dark.png`, animations: "disabled" });
    await page.emulateMedia({ colorScheme: "light" });

    await page.goto("/");
    await page.getByRole("button", { name: "Shelf", exact: true }).click();
    await expect(page.getByRole("button", { name: /^The Lamp House\. / })).toBeVisible();
    await page.mouse.move(1_300, 890);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${IMAGES}/shelf-light.png`, animations: "disabled" });

    await page.goto(`/projects/${id}/details`);
    const { path } = await download(page, "PDF");
    console.log("Exported", pdfPage(path, "The bell for low water", `${process.cwd()}/${IMAGES}/export-page.png`));
  });
});
