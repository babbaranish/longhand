import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ApiError } from "@/lib/api";
import { fromBase64, toBase64 } from "@/lib/base64";
import { SERVER, SyncEngine } from "@/lib/manuscript/sync-engine";
import { addParagraph, FakeServer, gate, paragraphs, removeParagraph, textOf, type, typeIn } from "./fake-server";

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const offline = () => {
  throw new ApiError("offline", "no network");
};
const refuse = (code: "unauthorized" | "too_large" | "invalid" | "not_found") => () => {
  throw new ApiError(code, code);
};

let server: FakeServer;
let engines: SyncEngine[];

function client(doc = new Y.Doc()) {
  const engine = new SyncEngine(doc, server.transport);
  engines.push(engine);
  return { doc, engine };
}
async function started(doc?: Y.Doc) {
  const made = client(doc);
  made.engine.start();
  await wait(0);
  server.requests.length = 0;
  return made;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(1);
  server = new FakeServer();
  engines = [];
});
afterEach(() => {
  engines.forEach((engine) => engine.destroy());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("first contact", () => {
  it("sends text that was already in the browser, and is not saved until the server has it", async () => {
    const doc = new Y.Doc();
    type(doc, "left over");
    const { engine } = client(doc);
    expect(engine.saveState).toBe("saving");
    engine.start();
    expect(engine.saveState).toBe("saving");
    await wait(0);
    expect(server.text).toBe("left over");
    expect(engine.saveState).toBe("saved");
    expect(engine.answered).toBe(true);
  });

  it("sends nothing for an empty chapter and takes the server's text", async () => {
    type(server.doc, "from the server");
    const { doc, engine } = client();
    engine.start();
    await wait(0);
    expect(server.requests[0].update).toBe("");
    expect(textOf(doc)).toBe("from the server");
    expect(engine.wordCount).toBe(3);
    expect(engine.projectWordCount).toBe(100);
    await wait(60_000);
    expect(server.requests).toHaveLength(1);
  });
});

describe("typing", () => {
  it("waits for a pause of 800 ms", async () => {
    const { doc, engine } = await started();
    type(doc, "a");
    await wait(700);
    type(doc, "b");
    await wait(799);
    expect(server.requests).toHaveLength(0);
    expect(engine.saveState).toBe("saving");
    await wait(1);
    expect(server.requests).toHaveLength(1);
    expect(server.text).toBe("ab");
    expect(engine.saveState).toBe("saved");
  });

  it("sends at least every 5 seconds while typing never pauses", async () => {
    const { doc } = await started();
    for (let i = 0; i < 51; i++) {
      type(doc, "x");
      await wait(100);
    }
    expect(server.requests).toHaveLength(1);
    expect(server.text.length).toBeGreaterThanOrEqual(50);
  });

  it("sends only what is new after a success", async () => {
    const { doc } = await started();
    type(doc, "x".repeat(5_000));
    await wait(800);
    type(doc, "y");
    await wait(800);
    expect(server.requests[1].update.length).toBeLessThan(100);
    expect(server.text).toHaveLength(5_001);
  });

  it("counts a deletion as an edit, though it leaves the state vector unchanged", async () => {
    const { doc, engine } = await started();
    type(doc, "keep drop");
    await wait(800);
    doc.getText("t").delete(4, 5);
    expect(engine.saveState).toBe("saving");
    await wait(800);
    expect(server.text).toBe("keep");
  });

  it("keeps edits typed during a request unconfirmed, then sends them", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    type(doc, "one ");
    await wait(800);
    type(doc, "two");
    await wait(3_000);
    expect(server.requests).toHaveLength(1);
    server.intercept = null;
    held.open();
    await wait(0);
    expect(server.text).toBe("one two");
    expect(server.requests).toHaveLength(2);
    expect(engine.saveState).toBe("saved");
  });

  it("never calls it saved between the answer and the edits typed meanwhile", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    type(doc, "one ");
    await wait(800);
    type(doc, "two");
    const seen: string[] = [];
    engine.subscribe(() => seen.push(`${engine.saveState}:${server.text}`));
    server.intercept = null;
    held.open();
    await wait(1_000);
    expect(seen).toContain("saved:one two");
    expect(seen).not.toContain("saved:one ");
  });
});

describe("failures", () => {
  it("survives a lost answer after the server already had the update", async () => {
    const { doc, engine } = await started();
    server.intercept = (merge) => {
      merge();
      return offline();
    };
    type(doc, "once");
    await wait(800);
    expect(engine.saveState).toBe("offline");
    expect(server.text).toBe("once");
    server.intercept = null;
    await wait(1_000);
    expect(server.text).toBe("once");
    expect(engine.saveState).toBe("saved");
  });

  it("is unharmed by the same update arriving twice", async () => {
    const { doc, engine } = await started();
    server.intercept = (merge) => {
      merge();
      return merge();
    };
    type(doc, "twice");
    await wait(800);
    expect(server.text).toBe("twice");
    expect(textOf(doc)).toBe("twice");
    expect(engine.saveState).toBe("saved");
  });

  it("backs off from 1 second to 30 seconds", async () => {
    const { doc } = await started();
    const at: number[] = [];
    server.intercept = () => {
      at.push(Date.now());
      return offline();
    };
    type(doc, "x");
    await wait(160_000);
    expect(at.slice(1, 9).map((time, i) => time - at[i])).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });

  it("spreads retries out, but never below a second", async () => {
    vi.mocked(Math.random).mockReturnValue(0);
    const { doc } = await started();
    const at: number[] = [];
    server.intercept = () => {
      at.push(Date.now());
      return offline();
    };
    type(doc, "x");
    await wait(10_000);
    expect(at.slice(1, 4).map((time, i) => time - at[i])).toEqual([1_000, 1_000, 2_000]);
  });

  it("keeps a long offline stretch of writing and sends all of it", async () => {
    const { doc, engine } = await started();
    server.intercept = offline;
    for (let i = 0; i < 200; i++) {
      type(doc, `${i} `);
      await wait(30_000);
    }
    expect(engine.saveState).toBe("offline");
    expect(server.text).toBe("");
    server.intercept = null;
    engine.wake();
    await wait(0);
    expect(server.text).toBe(textOf(doc));
    expect(engine.saveState).toBe("saved");
  });

  it("retries at once on the next edit, once 5 seconds have passed since the last try", async () => {
    const { doc, engine } = await started();
    server.intercept = offline;
    type(doc, "x");
    await wait(20_000); // tries at 0.8, 1.8, 3.8, 7.8 and 15.8 seconds, next at 31.8
    server.requests.length = 0;
    type(doc, "y"); // 4.2 seconds after the last try
    await wait(0);
    expect(server.requests).toHaveLength(0);
    await wait(1_000);
    server.intercept = null;
    type(doc, "z");
    await wait(0);
    expect(server.text).toBe("xyz");
    expect(engine.saveState).toBe("saved");
  });

  it("says to sign in again, then carries on by itself", async () => {
    const { doc, engine } = await started();
    server.intercept = refuse("unauthorized");
    type(doc, "still here");
    await wait(800);
    expect(engine.saveState).toBe("error");
    expect(engine.error).toMatch(/sign in again in another tab/i);
    type(doc, " and more");
    server.intercept = null;
    await wait(30_000);
    expect(server.text).toBe("still here and more");
    expect(engine.saveState).toBe("saved");
    expect(engine.error).toBeNull();
  });

  it.each(["too_large", "invalid"] as const)("does not keep hammering after %s, and keeps the text", async (code) => {
    const { doc, engine } = await started();
    server.intercept = refuse(code);
    type(doc, "big");
    await wait(800);
    expect(engine.saveState).toBe("error");
    await wait(3_600_000);
    expect(server.requests).toHaveLength(1);
    for (let i = 0; i < 100; i++) {
      type(doc, "x");
      await wait(100);
    }
    expect(server.requests.length).toBeLessThanOrEqual(2);
    expect(engine.dirty).toBe(true);
    server.intercept = null;
    engine.wake();
    await wait(0);
    expect(server.text).toBe(textOf(doc));
    expect(engine.saveState).toBe("saved");
  });

  it("takes nothing from other devices while its own text is refused, and says so", async () => {
    const { doc, engine } = await started();
    server.intercept = refuse("too_large");
    type(doc, "mine");
    await wait(800);
    server.intercept = null;
    server.doc.getText("t").insert(0, "theirs ");
    await expect(engine.pull()).rejects.toThrow(/too large/);
    expect(textOf(doc)).toBe("mine");
    expect(engine.saveState).toBe("error");
    expect(engine.error).toMatch(/changes made elsewhere won't show here/i);
    engine.wake();
    await wait(0);
    expect(textOf(doc)).toBe(server.text);
    expect(server.text).toContain("theirs");
    expect(engine.saveState).toBe("saved");
  });

  it("sends the text by itself once a deleted chapter has been restored", async () => {
    const { doc, engine } = await started();
    server.intercept = refuse("not_found");
    type(doc, "mine");
    await wait(800);
    expect(engine.saveState).toBe("error");
    server.intercept = null;
    const pulled = engine.pull();
    await wait(1_000);
    await pulled;
    expect(server.text).toBe("mine");
    expect(engine.saveState).toBe("saved");
  });

  it("gives a large upload longer before giving up on it", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      await held.passed;
      return merge();
    };
    type(doc, "x".repeat(2_000_000));
    await wait(800 + 60_000);
    held.open();
    await wait(0);
    expect(engine.saveState).toBe("saved");
    expect(server.requests).toHaveLength(1);
  });

  it("treats a nonsense answer as a failure", async () => {
    const { doc, engine } = await started();
    server.intercept = () => ({}) as never;
    type(doc, "x");
    await wait(800);
    expect(engine.saveState).toBe("error");
    expect(engine.dirty).toBe(true);
  });

  it("gives up on a request that never answers, and tries again", async () => {
    const { doc, engine } = await started();
    server.intercept = () => new Promise(() => {});
    type(doc, "x");
    await wait(800 + 30_000);
    expect(engine.saveState).toBe("offline");
    server.intercept = null;
    await wait(1_000);
    expect(server.text).toBe("x");
  });

});

describe("a server restored from a backup", () => {
  /** Puts the server back to the copy it had at some earlier point. */
  const backup = () => {
    const state = Y.encodeStateAsUpdate(server.doc);
    const revision = server.revision;
    return () => {
      server.doc = new Y.Doc();
      Y.applyUpdate(server.doc, state);
      server.revision = revision;
    };
  };

  it("gets the whole chapter from the first sync of a new session", async () => {
    const first = await started();
    type(first.doc, "old ");
    await wait(800);
    const restore = backup();
    type(first.doc, "confirmed, then lost by the restore ");
    await wait(800);
    expect(first.engine.saveState).toBe("saved");
    first.engine.destroy();
    restore();

    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(first.doc));
    type(doc, "new");
    const { engine } = client(doc);
    engine.start();
    expect(server.requests.at(-1)?.update).toBe(toBase64(Y.encodeStateAsUpdate(doc)));
    await wait(0);
    expect(server.text).toBe(textOf(doc));
    expect(server.text).toBe("old confirmed, then lost by the restore new");
    expect(engine.saveState).toBe("saved");
  });

  it("gets the whole chapter again in the middle of a session, before anything is called saved", async () => {
    const { doc, engine } = await started();
    type(doc, "old ");
    await wait(800);
    const restore = backup();
    type(doc, "confirmed, ");
    await wait(800);
    type(doc, "then lost ");
    await wait(800);
    restore();
    const saved: string[] = [];
    engine.subscribe(() => engine.saveState === "saved" && saved.push(server.text));
    type(doc, "after");
    await wait(2_000);
    expect(server.text).toBe(textOf(doc));
    expect(server.text).toBe("old confirmed, then lost after");
    expect(new Set(saved)).toEqual(new Set([textOf(doc)]));
  });

  it("is noticed by a pull too, and flush waits for the whole chapter", async () => {
    const { doc, engine } = await started();
    const restore = backup();
    type(doc, "text");
    await wait(800);
    restore();
    const pulled = engine.pull();
    await wait(0);
    expect(engine.saveState).toBe("saving");
    await engine.flush();
    await pulled;
    expect(server.text).toBe("text");
    expect(engine.saveState).toBe("saved");
  });

  it("gets the whole chapter when another device has since pushed the revision past the old one", async () => {
    const { doc, engine } = await started();
    type(doc, "old ");
    await wait(800);
    const restore = backup();
    type(doc, "confirmed, then lost ");
    await wait(800);
    restore();
    server.doc.getText("t").insert(0, "from the iPad ");
    server.revision = 50;
    const saved: string[] = [];
    engine.subscribe(() => engine.saveState === "saved" && saved.push(server.text));
    type(doc, "after");
    await wait(3_000);
    expect(server.text).toBe(textOf(doc));
    expect(server.text).toContain("confirmed, then lost after");
    expect(new Set(saved)).toEqual(new Set([textOf(doc)]));
  });

  it("sends the whole chapter when a pull is answered with a request for it", async () => {
    const { doc, engine } = await started();
    type(doc, "text");
    await wait(800);
    server.intercept = (merge) => ({ ...merge(), resend: true });
    const pulled = engine.pull();
    await wait(0);
    expect(engine.saveState).toBe("saving");
    server.intercept = null;
    await engine.flush();
    await pulled;
    expect(server.requests.at(-1)?.update).toBe(toBase64(Y.encodeStateAsUpdate(doc)));
    expect(engine.saveState).toBe("saved");
  });

  it("ends in an error when the server never stops asking, and recovers when it does", async () => {
    const { doc, engine } = await started();
    server.intercept = (merge) => ({ ...merge(), resend: true });
    type(doc, "x");
    await wait(3_600_000);
    expect(engine.saveState).toBe("error");
    expect(engine.dirty).toBe(true);
    expect(server.requests).toHaveLength(4);
    await expect(engine.flush()).rejects.toThrow();
    expect(server.requests).toHaveLength(5);
    server.intercept = null;
    engine.wake();
    await wait(0);
    expect(engine.saveState).toBe("saved");
  });
});

describe("a paragraph removed elsewhere while words are typed into it", () => {
  /** A chapter of two paragraphs, the second of which another device then removes. */
  async function shared() {
    addParagraph(server.doc, "Keep.");
    addParagraph(server.doc, "She wrote: ");
    const { doc, engine } = await started();
    expect(paragraphs(doc)).toHaveLength(2);
    const hold = () => {
      const held = gate();
      server.intercept = async (merge) => {
        const response = merge();
        await held.passed;
        return response;
      };
      return () => {
        server.intercept = null;
        held.open();
      };
    };
    return { doc, engine, hold };
  }

  it("sends words typed while a request is out", async () => {
    const { doc, engine, hold } = await shared();
    removeParagraph(server.doc, 1);
    const release = hold();
    typeIn(doc, 1, "sent ");
    await wait(900);
    typeIn(doc, 1, "WHILE WAITING");
    await wait(100);
    release();
    await wait(0);
    expect(paragraphs(doc)[1]).toContain("WHILE WAITING");
    expect(engine.saveState).toBe("saving");
    await wait(2_000);
    expect(server.received("WHILE WAITING")).toBe(true);
    expect(paragraphs(doc)).toEqual(paragraphs(server.doc));
    expect(engine.saveState).toBe("saved");
  });

  it("sends words typed during a poll, and the poll ends with the newest text", async () => {
    const { doc, engine, hold } = await shared();
    removeParagraph(server.doc, 1);
    const release = hold();
    const pulled = engine.pull();
    typeIn(doc, 1, "DURING THE POLL");
    await wait(100);
    release();
    await wait(2_000);
    await pulled;
    expect(server.received("DURING THE POLL")).toBe(true);
    expect(paragraphs(doc)).toEqual(paragraphs(server.doc));
  });

  it("sends refused words once they are accepted, whatever was asked for in between", async () => {
    const { doc, engine } = await shared();
    server.intercept = refuse("too_large");
    typeIn(doc, 1, "REFUSED");
    await wait(1_000);
    const before = server.requests.length;
    removeParagraph(server.doc, 1);
    server.intercept = null;
    await engine.pull().catch(() => {});
    server.requests.splice(0, before);
    await engine.flush();
    expect(server.received("REFUSED")).toBe(true);
    expect(engine.saveState).toBe("saved");
  });

  it("sends the words again before taking a restored server's deletion", async () => {
    const { doc, engine } = await shared();
    typeIn(doc, 1, "CONFIRMED THEN LOST");
    const old = Y.encodeStateAsUpdate(server.doc);
    const revision = server.revision;
    await wait(1_000);
    server.doc = new Y.Doc();
    Y.applyUpdate(server.doc, old);
    removeParagraph(server.doc, 1);
    server.revision = revision;
    server.requests.length = 0;
    const pulled = engine.pull();
    await wait(0);
    await engine.flush();
    await pulled;
    expect(server.received("CONFIRMED THEN LOST")).toBe(true);
    expect(paragraphs(doc)).toEqual(paragraphs(server.doc));
  });

  it("shows other devices' text at the first quiet moment of steady typing, without asking more often", async () => {
    const { doc, engine } = await shared();
    server.intercept = async (merge) => {
      const response = merge();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return response;
    };
    server.doc.getText("t").insert(0, "from the iPad");
    const pulled = engine.pull();
    for (let i = 0; i < 300; i++) {
      typeIn(doc, 0, "x");
      await wait(100);
    }
    expect(server.requests.length).toBeLessThanOrEqual(8);
    expect(textOf(doc)).toBe("");
    await wait(2_000);
    await pulled;
    expect(textOf(doc)).toBe("from the iPad");
    expect(engine.saveState).toBe("saved");
  });

  it("a pull whose answer had to wait fails if the next request does, and ends if the chapter is closed", async () => {
    for (const end of ["fail", "close"]) {
      const { doc, engine, hold } = await shared();
      const release = hold();
      const pulled = engine.pull().then(() => "done", () => "failed");
      typeIn(doc, 1, "x");
      release();
      await wait(0);
      if (end === "fail") server.intercept = offline;
      else engine.destroy();
      await wait(2_000);
      expect(await pulled).toBe(end === "fail" ? "failed" : "done");
      server.intercept = null;
      server.doc = new Y.Doc();
      engine.destroy();
    }
  });
});

describe("two clients", () => {
  it("merge their text without echoing it back", async () => {
    const a = await started();
    const b = await started();
    type(a.doc, "from a ");
    await wait(800);
    type(b.doc, "from b ");
    await wait(800);
    await a.engine.pull();
    expect(textOf(a.doc)).toBe(textOf(b.doc));
    expect(textOf(a.doc)).toContain("from a");
    expect(textOf(a.doc)).toContain("from b");
    expect(a.engine.saveState).toBe("saved");
    server.requests.length = 0;
    await wait(60_000);
    expect(server.requests).toHaveLength(0);
  });

  it("does not let undo take back the other device's text", async () => {
    const a = await started();
    const undo = new Y.UndoManager(a.doc.getText("t"));
    server.doc.getText("t").insert(0, "theirs");
    await a.engine.pull();
    expect(undo.undoStack).toHaveLength(0);
    expect(textOf(a.doc)).toBe("theirs");
  });

  it("uploads text it was holding back for a missing piece, once the server supplies the piece", async () => {
    const other = new Y.Doc();
    type(other, "first ");
    const first = Y.encodeStateAsUpdate(other);
    type(other, "second");
    const second = Y.encodeStateAsUpdate(other, Y.encodeStateVectorFromUpdate(first));
    const { doc, engine } = await started();
    Y.applyUpdate(doc, second, "another window");
    expect(textOf(doc)).toBe("");
    Y.applyUpdate(server.doc, first);
    await engine.pull();
    expect(textOf(doc)).toBe("first second");
    await wait(800);
    expect(server.text).toBe("first second");
  });
});

describe("flush and pull", () => {
  it("flush waits for a running request and then sends what came after it", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    type(doc, "one ");
    await wait(800);
    type(doc, "two");
    const flushed = engine.flush();
    server.intercept = null;
    held.open();
    await flushed;
    expect(server.text).toBe("one two");
    expect(engine.dirty).toBe(false);
  });

  it("flush rejects when the text cannot be confirmed, and the text is sent later", async () => {
    const { doc, engine } = await started();
    server.intercept = offline;
    type(doc, "x");
    await expect(engine.flush()).rejects.toThrow("no network");
    server.intercept = null;
    await wait(1_000);
    expect(server.text).toBe("x");
  });

  it("flush does nothing when everything is confirmed", async () => {
    const { engine } = await started();
    await engine.flush();
    expect(server.requests).toHaveLength(0);
  });

  it("pull asks again after a request that was already running", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    const first = engine.pull();
    const second = engine.pull();
    server.doc.getText("t").insert(0, "restored");
    server.intercept = null;
    held.open();
    await Promise.all([first, second]);
    expect(textOf(doc)).toBe("restored");
  });

  it("a failed pull recovers by itself", async () => {
    const { engine } = await started();
    server.intercept = offline;
    await expect(engine.pull()).rejects.toThrow();
    expect(engine.saveState).toBe("offline");
    server.intercept = null;
    await wait(1_000);
    expect(engine.saveState).toBe("saved");
  });
});

describe("closing the page", () => {
  it("sends the newest text even while an older request is still running, once", async () => {
    const { doc, engine } = await started();
    const closing: (boolean | undefined)[] = [];
    const spy = new SyncEngine(doc, (request, last) => {
      closing.push(last);
      return server.transport(request);
    });
    engines.push(spy);
    engine.destroy();
    spy.start();
    await wait(0);
    server.intercept = () => new Promise(() => {});
    type(doc, "one ");
    await wait(800);
    type(doc, "two");
    server.intercept = null;
    spy.sendBeforeClosing();
    spy.sendBeforeClosing();
    await wait(0);
    expect(closing).toEqual([false, false, true]);
    expect(server.text).toBe("one two");
    expect(spy.dirty).toBe(false);
  });

  it("does not let an older answer arriving late undo the confirmation", async () => {
    const { doc, engine } = await started();
    const held = gate();
    server.intercept = async (merge) => {
      const response = merge();
      await held.passed;
      return response;
    };
    type(doc, "one ");
    await wait(800);
    type(doc, "two");
    server.intercept = null;
    engine.sendBeforeClosing();
    await wait(0);
    held.open();
    await wait(0);
    expect(engine.dirty).toBe(false);
  });
});

it("marks server text with its own origin", async () => {
  const { doc, engine } = await started();
  const origins: unknown[] = [];
  doc.on("update", (_: Uint8Array, origin: unknown) => origins.push(origin));
  type(server.doc, "x");
  await engine.pull();
  expect(origins).toEqual([SERVER]);
});

it("sends the vector it had when the request was made", async () => {
  const { doc } = await started();
  type(doc, "x");
  await wait(800);
  expect(server.requests[0].stateVector).toBe(toBase64(Y.encodeStateVector(doc)));
  expect(fromBase64(server.requests[0].update).length).toBeGreaterThan(2);
  expect(server.requests[0].day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

it.each([1, 2, 3, 4, 5, 6, 7, 8])("loses nothing through random typing, failures and lost answers (run %i)", async (seed) => {
  let state = seed * 7919;
  const roll = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const clients = [await started(), await started()];
  const written: string[] = [];
  server.intercept = async (merge) => {
    const luck = roll();
    if (luck < 0.2) return offline();
    const response = merge();
    if (roll() < 0.5) await new Promise((resolve) => setTimeout(resolve, roll() * 4_000));
    if (luck < 0.4) return offline();
    return response;
  };
  for (let i = 0; i < 150; i++) {
    const { doc, engine } = clients[roll() < 0.5 ? 0 : 1];
    const word = `[${i}]`;
    written.push(word);
    type(doc, word);
    const action = roll();
    if (action < 0.1) engine.sendBeforeClosing();
    else if (action < 0.2) engine.wake();
    else if (action < 0.3) engine.pull().catch(() => {});
    await wait(roll() * 1_500);
    for (const each of clients) {
      if (each.engine.saveState !== "saved") continue;
      const missing = Y.encodeStateAsUpdate(each.doc, Y.encodeStateVector(server.doc));
      const copy = new Y.Doc();
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(server.doc));
      Y.applyUpdate(copy, missing);
      expect(textOf(copy)).toBe(server.text);
    }
  }
  server.intercept = null;
  await wait(60_000); // delayed answers need the clock to move
  expect(clients.map(({ engine }) => engine.saveState)).toEqual(["saved", "saved"]);
  for (const { engine } of clients) await engine.pull();
  expect(textOf(clients[0].doc)).toBe(server.text);
  expect(textOf(clients[1].doc)).toBe(server.text);
  for (const word of written) expect(server.text.split(word)).toHaveLength(2);
});
