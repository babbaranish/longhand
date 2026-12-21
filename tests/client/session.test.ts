import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import { putComment, updateComment } from "@/lib/comments/comments";
import { OnlyCopyError, Sessions } from "@/lib/manuscript/session";
import { YJS_FIELD } from "@/lib/types";
import { emptyState } from "@/server/manuscript/yjs";
import { FakeProfile } from "./fake-browser";
import { addParagraph, FakeServer, gate, paragraphs, removeParagraph, textOf, type, typeIn } from "./fake-server";

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const offline = () => {
  throw new ApiError("offline", "no network");
};

let server: FakeServer;
let profile: FakeProfile;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(1);
  server = new FakeServer();
  profile = new FakeProfile(server);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Opens a chapter the way the hook does. */
function open(sessions: Sessions, nodeId = "n1") {
  const changes = vi.fn();
  const close = sessions.open(nodeId, changes);
  return { close, changes, view: () => sessions.view(nodeId), doc: () => sessions.view(nodeId).doc! };
}
async function opened(sessions = new Sessions(profile.window()), nodeId = "n1") {
  const chapter = open(sessions, nodeId);
  await wait(0);
  return { sessions, ...chapter };
}
/** Leaves text in the browser that never reached the server, as a crash would. */
async function crashWith(text: string, nodeId = "n1") {
  const { doc } = await opened(undefined, nodeId);
  server.intercept = offline;
  type(doc(), text);
  await wait(0);
  vi.clearAllTimers();
  profile.channels.clear();
}

describe("opening", () => {
  it("shows nothing until the server has answered for a chapter this browser does not have", async () => {
    type(server.doc, "server text");
    const held = gate();
    server.intercept = async (merge) => {
      await held.passed;
      return merge();
    };
    const { view } = await opened();
    expect(view()).toMatchObject({ doc: null, save: { phase: "loading" }, error: null });
    held.open();
    await wait(0);
    expect(textOf(view().doc!)).toBe("server text");
    expect(view()).toMatchObject({ save: { phase: "saved" }, wordCount: 2, projectWordCount: 100 });
  });

  it("opens from the browser's copy while offline", async () => {
    await crashWith("written earlier");
    const { view, doc } = await opened();
    expect(textOf(doc())).toBe("written earlier");
    expect(view().save.phase).toBe("failed");
  });

  it("says so, and shows no page, when neither copy can be had", async () => {
    server.intercept = offline;
    const { view } = await opened();
    expect(view().doc).toBeNull();
    expect(view().save.phase).toBe("loading");
    expect(view().error).toMatch(/isn't stored in this browser/);
    server.intercept = null;
    await wait(1_000);
    expect(view().doc).not.toBeNull();
    expect(view().error).toBeNull();
  });

  describe("a new chapter that this browser holds only the blank paragraph of", () => {
    beforeEach(async () => {
      Y.applyUpdate(server.doc, emptyState());
      const { close } = await opened();
      close();
      await wait(2_000);
      expect(profile.stores.get("n1")).not.toHaveLength(0);
      typeIn(server.doc, 0, "Written on the other device.");
    });

    it("shows no page offline, where new words would join text it does not have", async () => {
      server.intercept = offline;
      const { view } = await opened();
      expect(view()).toMatchObject({ doc: null, save: { phase: "loading" }, error: expect.stringMatching(/isn't stored in this browser/) });
      server.intercept = null;
      await wait(1_000);
      expect(paragraphs(view().doc!)).toEqual(["<paragraph>Written on the other device.</paragraph>"]);
      expect(view().error).toBeNull();
    });

    it("shows no page online before the server's first answer", async () => {
      const held = gate();
      server.intercept = async (merge) => {
        await held.passed;
        return merge();
      };
      const { view } = await opened();
      expect(view()).toMatchObject({ doc: null, save: { phase: "loading" }, error: null });
      held.open();
      await wait(0);
      expect(paragraphs(view().doc!)).toEqual(["<paragraph>Written on the other device.</paragraph>"]);
    });
  });

  it("shows no page offline for text whose earlier part is missing, but does not take it for empty", async () => {
    const elsewhere = new Y.Doc();
    addParagraph(elsewhere, "Earlier.");
    const known = Y.encodeStateVector(elsewhere);
    typeIn(elsewhere, 0, " Later.");
    profile.stores.set("n1", [emptyState(), Y.encodeStateAsUpdate(elsewhere, known)]);
    server.intercept = offline;
    const { view, sessions } = await opened();
    expect(view()).toMatchObject({ doc: null, error: expect.stringMatching(/isn't stored in this browser/) });
    await expect(sessions.clearLocal()).rejects.toThrow();
    expect(profile.stores.size).toBe(1);
  });

  it("takes words in a new chapter that goes offline once it is open, and shows them again offline", async () => {
    Y.applyUpdate(server.doc, emptyState());
    const { view, doc } = await opened();
    server.intercept = offline;
    typeIn(doc(), 0, "First words.");
    await wait(60_000);
    expect(view()).toMatchObject({ doc: expect.anything(), save: { phase: "failed" } });
    vi.clearAllTimers();
    profile.channels.clear();

    const again = await opened();
    expect(paragraphs(again.doc())).toEqual(["<paragraph>First words.</paragraph>"]);
    server.intercept = null;
    await wait(1_000);
    expect(paragraphs(server.doc)).toEqual(["<paragraph>First words.</paragraph>"]);
  });

  it("gives the same view object until something changes", async () => {
    const { view } = await opened();
    expect(view()).toBe(view());
  });

  it("says that the draft was deleted elsewhere while its text is still stored, until it is back", async () => {
    const { view, doc } = await opened();
    expect(view().deleted).toBe(false);
    server.intercept = (merge) => ({ ...merge(), deleted: true });
    type(doc(), "x");
    await wait(5_000);
    expect(server.text).toBe("x");
    expect(view()).toMatchObject({ deleted: true, save: { phase: "saved" } });
    server.intercept = null;
    await view().pull();
    expect(view().deleted).toBe(false);
  });
});

describe("browser storage trouble", () => {
  it.each(["missing", "hangs"] as const)("keeps saving to the server and says so when storage is %s", async (storage) => {
    profile.storage = storage;
    const { view, doc } = await opened();
    await wait(5_000);
    expect(view().save).toMatchObject({ phase: "saved", warning: expect.stringMatching(/only being saved on the server/) });
    expect(view().error).toMatch(/only being saved on the server/);
    type(doc(), "x");
    await wait(5_000);
    expect(server.text).toBe("x");
    expect(view().save).toMatchObject({ phase: "saved", warning: expect.stringMatching(/only being saved on the server/) });
  });

  it("notices when a later write fails", async () => {
    const { sessions, view, doc } = await opened();
    type(doc(), "fine ");
    await wait(800);
    expect(view().save.phase).toBe("saved");
    profile.diskFull = true;
    server.intercept = offline;
    type(doc(), "not fine");
    await wait(0);
    expect(view().save).toMatchObject({ phase: "unsaved", warning: expect.stringMatching(/only being saved on the server/) });
    await wait(800);
    expect(view().error).toMatch(/only in this tab/);
    expect(sessions.atRisk()).toBe(true);
    server.intercept = null;
    await wait(1_000);
    expect(sessions.atRisk()).toBe(false);
    expect(view().error).toMatch(/only being saved on the server/);
  });

  it("takes the warning back by itself once the browser can store text again", async () => {
    const { sessions, view, doc } = await opened();
    server.intercept = offline;
    profile.diskFull = true;
    type(doc(), "x");
    await wait(0);
    expect(view().error).toMatch(/can't keep a copy/);
    expect(sessions.atRisk()).toBe(true);
    profile.diskFull = false;
    await wait(5_000);
    expect(sessions.atRisk()).toBe(false);
    expect(view().save.phase).toBe("failed");
    expect(profile.marks.size).toBe(1);
  });

  it("does not warn on leaving when the browser holds the text", async () => {
    const { sessions, doc } = await opened();
    server.intercept = offline;
    type(doc(), "x");
    await wait(0);
    expect(sessions.atRisk()).toBe(false);
  });
});

describe("leaving a chapter", () => {
  it("keeps sending after the chapter is closed, then lets go of it", async () => {
    const { close, doc } = await opened();
    server.intercept = offline;
    type(doc(), "typed just before leaving");
    close();
    await wait(60_000);
    expect(profile.closed).toBe(0);
    server.intercept = null;
    await wait(32_000);
    expect(server.text).toBe("typed just before leaving");
    expect(profile.closed).toBe(1);
    expect(profile.channels.size).toBe(0);
    server.requests.length = 0;
    await wait(120_000);
    expect(server.requests).toHaveLength(0);
  });

  it("keeps edits typed while a request was running when the chapter closed", async () => {
    const { close, doc } = await opened();
    const held = gate();
    server.intercept = async (merge) => {
      await held.passed;
      return merge();
    };
    type(doc(), "one ");
    await wait(800);
    type(doc(), "two");
    close();
    server.intercept = null;
    held.open();
    await wait(5_000);
    expect(server.text).toBe("one two");
    expect(profile.closed).toBe(1);
  });

  it("gives back the same document when reopened before it is confirmed", async () => {
    const { sessions, close, doc } = await opened();
    server.intercept = offline;
    const first = doc();
    type(first, "x");
    close();
    await wait(60_000);
    expect((await opened(sessions)).doc()).toBe(first);
    expect(profile.opened).toBe(1);
  });

  it("survives React mounting twice", async () => {
    const sessions = new Sessions(profile.window());
    open(sessions).close();
    const { view } = await opened(sessions);
    await wait(10_000);
    expect(profile.opened).toBe(1);
    expect(view().doc).not.toBeNull();
    expect(profile.closed).toBe(0);
  });

  it("lets go of an unedited chapter even when offline", async () => {
    server.intercept = offline;
    const { close } = await opened();
    close();
    await wait(1_000);
    expect(profile.closed).toBe(1);
  });

  it("keeps each chapter's text to itself when switching quickly", async () => {
    const sessions = new Sessions(profile.window());
    const a = await opened(sessions, "a");
    type(a.doc(), "for a");
    a.close();
    const b = open(sessions, "b");
    expect(b.view().doc).toBeNull();
    await wait(0);
    expect(b.doc()).not.toBe(a.doc());
    await wait(800);
    const restored = new Y.Doc();
    profile.stores.get("a")!.forEach((update) => Y.applyUpdate(restored, update));
    expect(textOf(restored)).toBe("for a");
  });
});

describe("telling the shelf that text was saved", () => {
  it("speaks up when text typed just before leaving lands, not before", async () => {
    const { sessions, close, doc } = await opened();
    type(doc(), "typed just before leaving");
    close();
    const saved = vi.fn();
    sessions.onTextSaved(saved);
    await wait(700);
    expect(saved).not.toHaveBeenCalled();
    await wait(200);
    expect(server.text).toBe("typed just before leaving");
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("keeps the news of a save that landed while nobody listened, and tells it once", async () => {
    const { sessions, close, doc } = await opened();
    type(doc(), "x");
    close();
    await wait(5_000);
    const saved = vi.fn();
    sessions.onTextSaved(saved)();
    expect(saved).toHaveBeenCalledTimes(1);
    sessions.onTextSaved(saved);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("stays silent when a chapter was only read, and after it stops listening", async () => {
    const { sessions, doc } = await opened();
    const saved = vi.fn();
    const stop = sessions.onTextSaved(saved);
    await wait(60_000);
    expect(saved).not.toHaveBeenCalled();
    stop();
    type(doc(), "x");
    await wait(800);
    expect(saved).not.toHaveBeenCalled();
  });

  it("speaks up when leftovers of a crash get through, even on a later try", async () => {
    await crashWith("survived");
    const sessions = new Sessions(profile.window());
    const saved = vi.fn();
    sessions.onTextSaved(saved);
    await sessions.syncLeftovers();
    expect(saved).not.toHaveBeenCalled();
    server.intercept = null;
    await wait(30_000);
    expect(server.text).toBe("survived");
    expect(saved).toHaveBeenCalledTimes(1);
  });
});

describe("after a crash", () => {
  it("knows which chapters were not confirmed, and sends them without opening them", async () => {
    await crashWith("survived");
    server.intercept = null;
    expect(server.text).toBe("");
    const sessions = new Sessions(profile.window());
    expect(await sessions.hasUnsaved()).toBe(true);
    await sessions.syncLeftovers();
    expect(server.text).toBe("survived");
    expect(await sessions.hasUnsaved()).toBe(false);
    await wait(1_000);
    expect(profile.closed).toBe(1);
  });

  it("keeps trying in the background when the server is still away", async () => {
    await crashWith("survived");
    const sessions = new Sessions(profile.window());
    await sessions.syncLeftovers();
    expect(await sessions.hasUnsaved()).toBe(true);
    await wait(10_000);
    server.intercept = null;
    await wait(30_000);
    expect(server.text).toBe("survived");
    expect(await sessions.hasUnsaved()).toBe(false);
  });

  it("does not forget a chapter whose local copy could not be read", async () => {
    await crashWith("survived");
    server.intercept = null;
    profile.storage = "missing";
    const sessions = new Sessions(profile.window());
    await sessions.syncLeftovers();
    await wait(5_000);
    expect(await sessions.hasUnsaved()).toBe(true);
  });

  it("does not clear the mark of another window that has typed since", async () => {
    const a = await opened();
    server.intercept = offline;
    type(a.doc(), "early ");
    await wait(0);
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    const b = await opened();
    profile.channels.clear(); // the windows stop hearing each other
    type(a.doc(), "late");
    await wait(0);
    held.open();
    await wait(0);
    expect(b.view().save.phase).toBe("saved");
    expect(profile.marks.size).toBe(1);
  });
});

describe("signing out", () => {
  it("refuses to delete local copies while text is unconfirmed", async () => {
    const { sessions, doc } = await opened();
    server.intercept = offline;
    type(doc(), "x");
    await wait(800);
    await expect(sessions.clearLocal()).rejects.toThrow(/not reached the server/);
    expect(profile.stores.size).toBe(1);
    server.intercept = null;
    await sessions.view("n1").flush();
    await sessions.clearLocal();
    expect(profile.stores.size).toBe(0);
  });

  it("sends unmarked copies before deleting them, in case the server lost text to a restored backup", async () => {
    const first = await opened();
    type(first.doc(), "confirmed, then lost");
    await wait(800);
    first.close();
    await wait(1_000);
    server.doc = new Y.Doc();
    server.revision = 0;
    const sessions = new Sessions(profile.window());
    await sessions.clearLocal();
    expect(server.text).toBe("confirmed, then lost");
    expect(profile.stores.size).toBe(0);
  });

  it("keeps the copies when the server can't be asked", async () => {
    const { sessions, doc } = await opened();
    type(doc(), "x");
    await wait(800);
    server.intercept = offline;
    await expect(new Sessions(profile.window()).clearLocal()).rejects.toThrow(/not reached the server/);
    expect(await sessions.hasUnsaved()).toBe(false);
    expect(profile.stores.size).toBe(1);
  });

  describe("with a chapter the server does not have", () => {
    const missing = () => {
      throw new ApiError("not_found", "gone");
    };
    const write = (doc: Y.Doc, text: string) => {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText(text)]);
      doc.getXmlFragment(YJS_FIELD).push([paragraph]);
    };
    /** Confirmed once, so unmarked. Then the server goes back to a time before the chapter. */
    async function lost(text = "only copy") {
      const { close, doc } = await opened();
      write(doc(), text);
      await wait(800);
      close();
      await wait(1_000);
      expect(profile.marks.size).toBe(0);
      server.intercept = missing;
      return new Sessions(profile.window());
    }

    it("never deletes the only copy, and says how many there are", async () => {
      const sessions = await lost();
      const error = await sessions.clearLocal().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(OnlyCopyError);
      expect(error).toMatchObject({ chapters: 1, message: expect.stringMatching(/1 chapter exists only/) });
      expect(profile.stores.size).toBe(1);
    });

    it("hands out the text, and clears once the writer has chosen to", async () => {
      const sessions = await lost();
      const only = await sessions.onlyCopies();
      expect(only).toEqual([{ nodeId: "n1", text: "only copy" }]);
      expect(profile.stores.size).toBe(1);
      await sessions.clearLocal(only);
      expect(profile.stores.size).toBe(0);
    });

    it("does the same for text that was never confirmed, and is not blocked afterwards", async () => {
      const { close, sessions, doc } = await opened();
      server.intercept = missing;
      write(doc(), "never confirmed");
      await wait(800);
      close();
      await expect(sessions.clearLocal()).rejects.toBeInstanceOf(OnlyCopyError);
      await sessions.clearLocal(await sessions.onlyCopies());
      expect(profile.stores.size).toBe(0);
      expect(profile.marks.size).toBe(0);
      expect(await sessions.hasUnsaved()).toBe(false);
      await sessions.clearLocal();
    });

    it("refuses again when the text has changed since the writer was given it", async () => {
      const { sessions, doc } = await opened();
      server.intercept = missing;
      write(doc(), "first");
      await wait(800);
      const only = await sessions.onlyCopies();
      write(doc(), "typed later");
      await expect(sessions.clearLocal(only)).rejects.toBeInstanceOf(OnlyCopyError);
      expect(profile.stores.size).toBe(1);
      expect(profile.marks.size).toBe(1);
    });

    it("clears nothing else that is unconfirmed along with it", async () => {
      const sessions = await lost();
      const only = await sessions.onlyCopies();
      server.intercept = offline;
      await expect(sessions.clearLocal(only)).rejects.toThrow(/not reached the server/);
      expect(profile.stores.size).toBe(1);
    });

    it("hands out the comments too, and counts a comment written afterwards as new", async () => {
      const { sessions, doc } = await opened();
      write(doc(), "Chapter text");
      const comment = (id: string, text: string, quote: string) =>
        putComment(doc(), { id, text, quote, createdAt: "2026-12-20T10:00:00.000Z", resolvedAt: null });
      comment("00000000-0000-4000-8000-000000000001", "Is this too slow?", "Chapter");
      await wait(800);
      server.intercept = missing;
      const only = await sessions.onlyCopies();
      expect(only[0].text).toBe('Chapter text\n\nComments\n\nOn "Chapter":\nIs this too slow?');
      comment("00000000-0000-4000-8000-000000000002", "One more thought", "");
      await expect(sessions.clearLocal(only)).rejects.toBeInstanceOf(OnlyCopyError);
      expect(profile.stores.size).toBe(1);
      updateComment(doc(), "00000000-0000-4000-8000-000000000001", { resolvedAt: "2026-12-20T11:00:00.000Z" });
      const again = await sessions.onlyCopies();
      expect(again[0].text).toContain("One more thought");
      expect(again[0].text).toContain('On "Chapter" (resolved):');
      await sessions.clearLocal(again);
      expect(profile.stores.size).toBe(0);
    });

    it("does not take an unreadable copy for an empty one", async () => {
      const sessions = await lost();
      profile.storage = "missing";
      await expect(sessions.clearLocal()).rejects.toThrow(/could not read/);
      server.intercept = null;
      await expect(new Sessions(profile.window()).clearLocal()).rejects.toThrow(/could not read/);
      expect(profile.stores.size).toBe(1);
    });

    it("is not held up by a copy with nothing in it", async () => {
      const sessions = await lost();
      profile.stores.set("n1", [Y.encodeStateAsUpdate(new Y.Doc())]);
      await sessions.clearLocal();
      expect(profile.stores.size).toBe(0);
    });

    it("is not held up by a new chapter that nobody wrote in", async () => {
      const sessions = await lost();
      profile.stores.set("n1", [emptyState()]);
      await sessions.clearLocal();
      expect(profile.stores.size).toBe(0);
    });

    it("notices it for a chapter that is still open in this window", async () => {
      const { sessions, doc } = await opened();
      write(doc(), "open and confirmed");
      await wait(800);
      server.intercept = missing;
      await expect(sessions.clearLocal()).rejects.toBeInstanceOf(OnlyCopyError);
      expect(profile.stores.size).toBe(1);
    });
  });

  it("refuses when the text is only in memory", async () => {
    profile.storage = "missing";
    const { sessions, doc } = await opened();
    server.intercept = offline;
    type(doc(), "x");
    expect(await sessions.hasUnsaved()).toBe(true);
  });

  it("counts an unreadable list of marks as unsaved text", async () => {
    const browser = profile.window();
    browser.marks.all = async () => {
      throw new Error("no storage");
    };
    expect(await new Sessions(browser).hasUnsaved()).toBe(true);
  });
});

describe("two windows", () => {
  it("pass edits to each other at once, also without a server", async () => {
    const a = await opened();
    const b = await opened();
    server.intercept = offline;
    type(a.doc(), "hello");
    await wait(0);
    expect(textOf(b.doc())).toBe("hello");
    type(b.doc(), " there");
    await wait(0);
    expect(textOf(a.doc())).toBe("hello there");
  });

  it("does not call text saved in either window until the server has it", async () => {
    const a = await opened();
    const b = await opened();
    server.intercept = offline;
    type(a.doc(), "x");
    await wait(0);
    expect(b.view().save.phase).toBe("unsaved");
    server.intercept = null;
    await wait(800);
    expect([a.view().save.phase, b.view().save.phase]).toEqual(["saved", "saved"]);
    server.requests.length = 0;
    await wait(20_000);
    expect(server.requests).toHaveLength(0);
  });

  describe("with a paragraph removed under the words typed into it", () => {
    async function both() {
      addParagraph(server.doc, "Keep.");
      addParagraph(server.doc, "She wrote: ");
      const a = await opened();
      const b = await opened();
      await wait(1_000);
      server.requests.length = 0;
      return { a, b };
    }

    it("sends the words when the other window hears of the removal first", async () => {
      const { a, b } = await both();
      removeParagraph(server.doc, 1);
      const held = gate();
      server.intercept = async (merge) => {
        const response = merge();
        await held.passed;
        return response;
      };
      void a.view().pull();
      await wait(0);
      typeIn(b.doc(), 1, "IN WINDOW B"); // a has heard of it, so a holds its answer back too
      await wait(200);
      server.intercept = null;
      held.open();
      await wait(5_000);
      expect(server.received("IN WINDOW B")).toBe(true);
      expect(paragraphs(a.doc())).toEqual(paragraphs(server.doc));
      expect(paragraphs(b.doc())).toEqual(paragraphs(server.doc));
      expect(b.view().save.phase).toBe("saved");
    });

    it("sends the words when the removal crosses them on the way", async () => {
      const { a, b } = await both();
      removeParagraph(server.doc, 1);
      const pulled = a.view().pull();
      typeIn(b.doc(), 1, "CROSSING");
      profile.channels.forEach((channel) => channel.drop()); // a does not hear of it in time
      await pulled;
      await wait(5_000);
      expect(server.received("CROSSING")).toBe(true);
      await b.view().pull();
      expect(paragraphs(b.doc())).toEqual(paragraphs(server.doc));
    });

    it("keeps unsent words when the writer removes their paragraph in a window that had not heard of them", async () => {
      const { a, b } = await both();
      server.intercept = offline;
      typeIn(b.doc(), 1, "NOT HEARD");
      profile.channels.forEach((channel) => channel.drop());
      removeParagraph(a.doc(), 1);
      await wait(0);
      expect(paragraphs(b.doc())[1]).toContain("NOT HEARD");
      server.intercept = null;
      server.requests.length = 0;
      await wait(40_000);
      expect(server.received("NOT HEARD")).toBe(true);
      expect(paragraphs(b.doc())).toEqual(paragraphs(server.doc));
    });

    it("passes on at once what the writer removes after seeing it, also offline", async () => {
      const { a, b } = await both();
      server.intercept = offline;
      typeIn(b.doc(), 1, "seen in both");
      await wait(0);
      expect(paragraphs(a.doc())[1]).toContain("seen in both");
      removeParagraph(a.doc(), 1);
      await wait(0);
      expect(paragraphs(b.doc())).toHaveLength(1);
    });
  });

  it("hands unstored text to a window opened later", async () => {
    profile.storage = "missing";
    const a = await opened();
    server.intercept = offline;
    type(a.doc(), "only in memory");
    const b = await opened();
    await wait(5_000);
    expect(textOf(b.doc())).toBe("only in memory");
  });

  it("passes on text from the server without uploading it again", async () => {
    const a = await opened();
    const b = await opened();
    server.doc.getText("t").insert(0, "from the iPad");
    await a.view().pull();
    await wait(0);
    expect(textOf(b.doc())).toBe("from the iPad");
    expect(b.view().save.phase).toBe("saved");
  });
});

describe("page events", () => {
  it("fetches other devices' edits every 30 seconds, only for open chapters", async () => {
    const { close, doc } = await opened();
    server.doc.getText("t").insert(0, "elsewhere");
    await wait(30_000);
    expect(textOf(doc())).toBe("elsewhere");
    close();
    await wait(1_000);
    server.requests.length = 0;
    await wait(90_000);
    expect(server.requests).toHaveLength(0);
  });

  it("stops asking while hidden, and asks at once on return", async () => {
    const { sessions, doc } = await opened();
    profile.visible = false;
    server.requests.length = 0;
    await wait(90_000);
    expect(server.requests).toHaveLength(0);
    server.doc.getText("t").insert(0, "elsewhere");
    sessions.wake();
    await wait(0);
    expect(textOf(doc())).toBe("elsewhere");
  });

  it("sends pending text at once when the page is hidden", async () => {
    const closing: string[] = [];
    const { sessions, doc } = await opened(new Sessions(profile.window(closing)));
    type(doc(), "last words");
    sessions.hide();
    await wait(0);
    expect(closing).toEqual(["n1"]);
    expect(server.text).toBe("last words");
  });
});

describe("save status", () => {
  const phases = (view: () => { save: { phase: string } }, changes: ReturnType<typeof vi.fn>) => {
    const seen: string[] = [];
    changes.mockImplementation(() => {
      if (seen.at(-1) !== view().save.phase) seen.push(view().save.phase);
    });
    return seen;
  };

  it("never says saving while a chapter opens, and then gives the server's time", async () => {
    server.savedAt = "2026-01-02T03:04:05.000Z";
    type(server.doc, "text");
    const sessions = new Sessions(profile.window());
    const { view, changes } = open(sessions);
    const seen = phases(view, changes);
    await wait(0);
    expect(seen).toEqual(["loading", "saved"]);
    expect(view().save).toMatchObject({ savedAt: "2026-01-02T03:04:05.000Z", manual: false, error: null, warning: null });
  });

  it("goes from unsaved to saving only when the request starts, and to saved when the server confirms", async () => {
    const { view, doc, changes } = await opened();
    const held = gate();
    server.intercept = async (merge) => {
      const answer = merge();
      await held.passed;
      return answer;
    };
    const seen = phases(view, changes);
    type(doc(), "a");
    await wait(799);
    expect(seen).toEqual(["unsaved"]);
    await wait(1);
    expect(seen).toEqual(["unsaved", "saving"]);
    type(doc(), "b");
    await wait(0);
    expect(view().save.phase).toBe("saving");
    held.open();
    await wait(0);
    expect(view().save.phase).toBe("unsaved");
    await wait(800);
    expect(seen).toEqual(["unsaved", "saving", "unsaved", "saving", "saved"]);
    expect(view().save.savedAt).toBe(server.savedAt);
  });

  it("says nothing about saving for a poll", async () => {
    const { view, changes } = await opened();
    const seen = phases(view, changes);
    await wait(60_000);
    expect(seen).toEqual([]);
  });

  it("calls a save the writer asked for manual until the next edit", async () => {
    const { view, doc } = await opened();
    type(doc(), "a");
    await view().flush({ manual: true });
    expect(view().save).toMatchObject({ phase: "saved", manual: true });
    await view().flush();
    expect(view().save.manual).toBe(true);
    type(doc(), "b");
    await wait(800);
    expect(view().save).toMatchObject({ phase: "saved", manual: false });
    // Nothing is left to send, but the writer asked and everything is saved.
    await view().flush({ manual: true });
    expect(view().save).toMatchObject({ phase: "saved", manual: true });
  });

  it("says the words are kept here when the server can't be reached, and sends them at once on retry", async () => {
    const { view, doc, changes } = await opened();
    server.intercept = offline;
    type(doc(), "words");
    await wait(800);
    expect(view().save).toMatchObject({ phase: "failed", error: expect.stringMatching(/kept in this browser/) });

    // Trying again by itself changes nothing on the page.
    const seen = phases(view, changes);
    await wait(10_000);
    expect(seen).toEqual([]);

    view().save.onRetry!();
    expect(view().save).toMatchObject({ phase: "saving", error: null });
    await wait(0);
    expect(view().save.phase).toBe("failed");
    server.intercept = null;
    view().save.onRetry!();
    await wait(0);
    expect(view().save).toMatchObject({ phase: "saved", manual: true, error: null });
    expect(server.text).toBe("words");
  });

  it("does not call it a failed save when only fetching fails", async () => {
    const { view, doc } = await opened();
    server.intercept = offline;
    await wait(30_000);
    expect(view().save).toMatchObject({ phase: "saved", error: null, warning: expect.stringMatching(/keep writing/) });
    type(doc(), "a");
    expect(view().save).toMatchObject({ phase: "failed", warning: null });
  });

  it("offers words left by a crash as unsaved, and counts them as saved only once they are sent", async () => {
    await crashWith("left");
    const { view } = await opened();
    expect(view().save.phase).toBe("failed");
    server.intercept = null;
    await wait(1_000);
    expect(view().save.phase).toBe("saved");
  });

  it("warns, but does not call it failed, when only the browser can't store the text", async () => {
    profile.diskFull = true;
    const { view, doc } = await opened();
    type(doc(), "a");
    await wait(800);
    expect(view().save).toMatchObject({ phase: "saved", error: null, warning: expect.stringMatching(/only being saved on the server/) });

    server.intercept = offline;
    type(doc(), "b");
    await wait(800);
    expect(view().save.phase).toBe("failed");
    expect(view().save.error).toMatch(/only in this tab/);
    expect(view().save.error).not.toMatch(/kept in this browser/);
  });

  it("says failed when the server no longer has the chapter, although nothing is unsent", async () => {
    const { view } = await opened();
    server.intercept = () => {
      throw new ApiError("not_found", "gone");
    };
    await wait(30_000);
    expect(view().save).toMatchObject({ phase: "failed", error: expect.stringMatching(/copy it somewhere safe/) });
  });

  it("gives no reason to redraw when a poll brings nothing new", async () => {
    const { view } = await opened();
    const { save } = view();
    await wait(30_000);
    expect(view().save).toBe(save);
  });
});
