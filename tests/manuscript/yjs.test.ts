import { getSchema, Node } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import StarterKit from "@tiptap/starter-kit";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { countWords } from "@/lib/words";
import { YJS_FIELD } from "@/lib/types";
import { AppError } from "@/server/errors";
import {
  appendText, diffFor, editText, emptyState, hiddenText, mergeUpdates, needsResend, removesText, replaceContent, toJSON, toPlainText,
} from "@/server/manuscript/yjs";
import { body, client, el, p, stateOf, textIn, write } from "./helpers";

const bold = { bold: {} };

function invalid(run: () => unknown) {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe("invalid");
}

/** What the sync route does for one window: merge what it sends, then give it what it is missing. */
function sync(server: Uint8Array, window: Y.Doc) {
  const next = mergeUpdates(server, stateOf(window));
  Y.applyUpdate(window, diffFor(next, Y.encodeStateVector(window)));
  return next;
}

describe("mergeUpdates", () => {
  it("keeps everything from two windows that were edited offline at once", () => {
    let server = stateOf(write(client(), p("It was raining."), p("She waited.")));
    const a = client(server);
    const b = client(server);
    textIn(a, 0).insert(15, " Hard.");
    write(a, p("From the laptop."));
    textIn(b, 0).insert(0, "That night ");
    textIn(b, 1).insert(11, " Alone.");
    write(b, p("From the phone."));

    server = sync(server, a);
    server = sync(server, b);
    server = sync(server, a);

    expect(toJSON(stateOf(a))).toEqual(toJSON(server));
    expect(toJSON(stateOf(b))).toEqual(toJSON(server));
    const text = toPlainText(server);
    expect(text.startsWith("That night It was raining. Hard.\n\nShe waited. Alone.\n\n")).toBe(true);
    expect(text).toContain("From the laptop.");
    expect(text).toContain("From the phone.");
  });

  it("gives the same result whichever window saves first", () => {
    const base = stateOf(write(client(), p("Start.")));
    const a = stateOf(write(client(base), p("A")));
    const b = stateOf(write(client(base), p("B")));
    const one = mergeUpdates(mergeUpdates(base, a), b);
    const two = mergeUpdates(mergeUpdates(base, b), a);
    expect(toPlainText(one)).toBe(toPlainText(two));
  });

  it("returns the very same state when an update brings nothing new", () => {
    const window = write(client(), p("Once."));
    const state = mergeUpdates(emptyState(), stateOf(window));
    expect(mergeUpdates(state, stateOf(window))).toBe(state);
    expect(mergeUpdates(state, new Uint8Array())).toBe(state);
  });

  it("stores updates that arrive out of order and completes them later", () => {
    const window = client();
    const updates: Uint8Array[] = [];
    window.on("update", (update: Uint8Array) => updates.push(update));
    write(window, p("First."));
    textIn(window, 0).insert(6, " Second.");
    textIn(window, 0).insert(14, " Third.");
    expect(updates).toHaveLength(3);

    let state = emptyState();
    for (const update of [updates[2], updates[0], updates[2], updates[1], updates[0]]) state = mergeUpdates(state, update);
    expect(toPlainText(state)).toBe("First. Second. Third.");
  });

  it("refuses damaged bytes without touching the saved state", () => {
    const state = stateOf(write(client(), p("Safe.")));
    const copy = state.slice();
    invalid(() => mergeUpdates(state, new Uint8Array([255, 255, 255, 255, 255, 255])));
    invalid(() => mergeUpdates(state, state.subarray(0, state.length - 4)));
    invalid(() => mergeUpdates(new Uint8Array([9, 9, 9]), state));
    invalid(() => diffFor(state, new Uint8Array([250])));
    invalid(() => toPlainText(new Uint8Array([9, 9, 9])));
    invalid(() => toJSON(new Uint8Array([9, 9, 9])));
    expect(state).toEqual(copy);
  });

  it("never throws anything but an invalid error for random damage", () => {
    const good = stateOf(write(client(), p("Some text ", ["in bold", bold]), el("sceneBreak"), p("More.")));
    for (let i = 0; i < good.length; i++) {
      for (const value of [0, 127, 255]) {
        const bad = good.slice();
        bad[i] = value;
        try {
          toPlainText(mergeUpdates(good, bad));
        } catch (error) {
          expect(error).toBeInstanceOf(AppError);
        }
      }
    }
  });

  it("ignores other roots instead of refusing the writer's text", () => {
    const window = write(client(), p("Real text."));
    window.getMap("something").set("a", 1);
    expect(toPlainText(mergeUpdates(emptyState(), stateOf(window)))).toBe("Real text.");
  });

  it("merges a 10,000-word chapter in under 150 ms", () => {
    const window = client();
    for (let i = 0; i < 200; i++) write(window, p("word ".repeat(50).trim()));
    const state = stateOf(window);
    const other = client(state);
    textIn(other, 100).insert(0, "extra ");
    const update = diffFor(stateOf(other), Y.encodeStateVector(window));
    mergeUpdates(state, update); // warm up
    const started = performance.now();
    const merged = mergeUpdates(state, update);
    expect(performance.now() - started).toBeLessThan(150);
    expect(countWords(toPlainText(merged))).toBe(10_001);
  });
});

describe("diffFor", () => {
  it("sends only what the window is missing, and everything to a window that has nothing", () => {
    const old = stateOf(write(client(), p("a long first paragraph ".repeat(50))));
    const window = client(old);
    const state = stateOf(write(client(old), p("New.")));
    const diff = diffFor(state, Y.encodeStateVector(window));
    expect(diff.length).toBeLessThan(200);
    Y.applyUpdate(window, diff);
    expect(toPlainText(stateOf(window))).toBe(toPlainText(state));
    expect(toPlainText(diffFor(state, new Uint8Array()))).toBe(toPlainText(state));
  });
});

describe("toPlainText", () => {
  it("writes blocks, lists, quotes, line breaks and scene breaks", () => {
    const doc = write(
      client(),
      el("heading", [new Y.XmlText("The title")], { level: "1" }),
      p("Plain and ", ["bold", bold], " text.", el("hardBreak"), "Next line."),
      p(),
      el("sceneBreak"),
      el("bulletList", [el("listItem", [p("One")]), el("listItem", [p("Two"), p("Two again")])]),
      el("blockquote", [p("Quoted"), p("Twice")]),
      el("image", [], { assetId: "x", alt: "not text" }),
      p("Last", el("image", [], { alt: "no" }), "."),
    );
    expect(toPlainText(stateOf(doc))).toBe(
      ["The title", "Plain and bold text.\nNext line.", "* * *", "One", "Two", "Two again", "Quoted", "Twice", "Last."].join("\n\n"),
    );
  });

  it("is empty for a new chapter", () => {
    expect(toPlainText(emptyState())).toBe("");
    expect(toPlainText(stateOf(write(client(), p())))).toBe("");
  });

  it("drops null characters, which Postgres cannot store", () => {
    expect(toPlainText(stateOf(write(client(), p("be\u0000fore"))))).toBe("before");
  });

  it("keeps angle brackets and ampersands as typed", () => {
    expect(toPlainText(stateOf(write(client(), p("a < b & ", ["c > d", bold]))))).toBe("a < b & c > d");
  });
});

describe("toJSON", () => {
  it("gives back what Tiptap wrote", () => {
    const sceneBreak = Node.create({ name: "sceneBreak", group: "block", atom: true });
    const json = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hi " }, { type: "text", text: "you", marks: [{ type: "bold" }] }] },
        { type: "sceneBreak" },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Two" }] },
      ],
    };
    const doc = prosemirrorJSONToYDoc(getSchema([StarterKit, Image, sceneBreak]), json, YJS_FIELD);
    expect(toJSON(stateOf(doc))).toEqual(json);
    expect(toPlainText(stateOf(doc))).toBe("Hi you\n\n* * *\n\nTwo");
    expect(toJSON(emptyState())).toMatchObject({ type: "doc", content: [{ type: "paragraph" }] });
  });
});

describe("replaceContent", () => {
  const old = () =>
    stateOf(
      write(
        client(),
        p("Opening."),
        el("bulletList", [el("listItem", [p("A ", ["bold", bold], " point")])]),
        el("paragraph", [new Y.XmlText("Centred")], { textAlign: "center" }),
      ),
    );

  it("makes the chapter equal to the old version, with marks, attributes and nesting", () => {
    const now = client(old());
    body(now).delete(1, 2);
    write(now, p("New middle."), p("New end."));
    expect(toJSON(replaceContent(stateOf(now), old()))).toEqual(toJSON(old()));
  });

  it("works for a version with another history, an empty version and an empty chapter", () => {
    const other = stateOf(write(client(), p("Unrelated.")));
    expect(toJSON(replaceContent(other, old()))).toEqual(toJSON(old()));
    expect(toPlainText(replaceContent(old(), emptyState()))).toBe("");
    expect(toJSON(replaceContent(emptyState(), old()))).toEqual(toJSON(old()));
  });

  it("does not duplicate text when a window that missed the restore comes back", () => {
    const version = old();
    let server = stateOf(write(client(version), p("Written after the version.")));
    const stale = client(server);

    server = replaceContent(server, version);
    write(stale, p("Typed offline during the restore."));
    server = sync(server, stale);

    const expected = `${toPlainText(version)}\n\nTyped offline during the restore.`;
    expect(toPlainText(server)).toBe(expected);
    expect(toPlainText(stateOf(stale))).toBe(expected);
  });

  it("does not bring removed text back when a stale window sends its whole old state", () => {
    const version = old();
    const before = stateOf(write(client(version), p("Removed by the restore.")));
    const restored = replaceContent(before, version);
    expect(toPlainText(mergeUpdates(restored, before))).toBe(toPlainText(version));
  });

  it("keeps offline edits inside paragraphs the restore did not change", () => {
    const version = stateOf(write(client(), p("Same start."), p("Old middle."), p("Same end.")));
    const now = client(version);
    textIn(now, 1).insert(0, "Rewritten. ");
    let server = stateOf(now);
    const stale = client(server);
    server = replaceContent(server, version);
    textIn(stale, 0).insert(11, " Offline one.");
    textIn(stale, 2).insert(9, " Offline two.");
    server = sync(server, stale);
    expect(toPlainText(server)).toBe("Same start. Offline one.\n\nOld middle.\n\nSame end. Offline two.");
  });

  it("can be undone by restoring the state from before it", () => {
    const before = stateOf(write(client(old()), p("Later work.")));
    const restored = replaceContent(before, old());
    expect(toJSON(replaceContent(restored, before))).toEqual(toJSON(before));
  });
});

describe("editText", () => {
  const replaceAll = (find: string, insert: string) => (text: string) => {
    const edits: { start: number; end: number; insert: string }[] = [];
    for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) {
      edits.push({ start: at, end: at + find.length, insert });
    }
    return edits;
  };

  it("replaces a match that spans bold and plain text, using the marks at its start", () => {
    const state = stateOf(write(client(), p("The ", ["old ", bold], "house stood.")));
    const result = editText(state, replaceAll("old house", "new home"));
    expect(result.changes).toBe(1);
    expect(toJSON(result.state).content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "The " },
          { type: "text", text: "new home", marks: [{ type: "bold" }] },
          { type: "text", text: " stood." },
        ],
      },
    ]);
  });

  it("gives plain text to a match that starts plain and ends bold", () => {
    const state = stateOf(write(client(), p("an old ", ["house", bold], " stood")));
    const { state: next } = editText(state, replaceAll("old house", "inn"));
    expect(toJSON(next).content?.[0].content).toEqual([{ type: "text", text: "an inn stood" }]);
  });

  it.each([
    ["grows", "Annabelle"],
    ["shrinks", "A"],
    ["disappears", ""],
  ])("handles several matches in one paragraph when the text %s", (_name, insert) => {
    const state = stateOf(write(client(), p("Ann met Ann. ", ["Ann", bold], " left."), el("blockquote", [p("Ann")])));
    const result = editText(state, replaceAll("Ann", insert));
    expect(result.changes).toBe(4);
    const expected = [`${insert} met ${insert}. ${insert} left.`, insert].filter(Boolean).join("\n\n");
    expect(toPlainText(result.state)).toBe(expected);
  });

  it("does not match across a line break or an inline image", () => {
    const seen: string[] = [];
    const state = stateOf(write(client(), p("one", el("hardBreak"), "two", el("image"), "three")));
    const result = editText(state, (text) => {
      seen.push(text);
      return [...replaceAll("onetwo", "x")(text), ...replaceAll("twothree", "x")(text)];
    });
    expect(seen).toEqual(["one\uFFFCtwo\uFFFCthree"]);
    expect(result).toEqual({ state, changes: 0 });
  });

  it("edits text after a line break at the right place", () => {
    const state = stateOf(write(client(), p("one", el("hardBreak"), "two ", ["three", bold])));
    expect(toPlainText(editText(state, replaceAll("two three", "four")).state)).toBe("one\nfour");
  });

  it("leaves an edit that would swallow a line break undone", () => {
    const state = stateOf(write(client(), p("one", el("hardBreak"), "two")));
    expect(editText(state, () => [{ start: 0, end: 7, insert: "x" }])).toEqual({ state, changes: 0 });
  });

  it("refuses overlapping edits rather than garbling the text", () => {
    const state = stateOf(write(client(), p("abcdef")));
    expect(() => editText(state, () => [{ start: 0, end: 3, insert: "x" }, { start: 2, end: 4, insert: "y" }])).toThrow();
    expect(() => editText(state, () => [{ start: 0, end: 99, insert: "x" }])).toThrow();
  });

  it("returns the same state when nothing matched", () => {
    const state = stateOf(write(client(), p("Nothing here.")));
    expect(editText(state, () => []).state).toBe(state);
  });

  it("merges with typing that happened at the same time", () => {
    const state = stateOf(write(client(), p("Ann left.")));
    const window = client(state);
    textIn(window, 0).insert(9, " Then it rained.");
    const replaced = editText(state, replaceAll("Ann", "Beth")).state;
    expect(toPlainText(mergeUpdates(replaced, stateOf(window)))).toBe("Beth left. Then it rained.");
  });

  it("matches plain string editing for random marks and edits", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 200; round++) {
      const parts = Array.from({ length: 1 + random(6) }, () => "abc def 🙂 ".slice(0, 1 + random(8)).replace(/[\uD800-\uDBFF]$/, ""));
      const state = stateOf(write(client(), p(...parts.map((part) => (random(2) ? part : ([part, bold] as [string, typeof bold]))))));
      const text = parts.join("");
      const edits: { start: number; end: number; insert: string }[] = [];
      for (let at = random(4); at < text.length; at += random(5)) {
        const end = Math.min(text.length, at + 1 + random(6));
        edits.push({ start: at, end, insert: "xyz".slice(0, random(4)) });
        at = end;
      }
      // Cutting an emoji in half is not something a search can ask for.
      if (edits.some(({ start, end }) => /^[\uDC00-\uDFFF]/.test(text.slice(start)) || /^[\uDC00-\uDFFF]/.test(text.slice(end)))) continue;
      const expected = [...edits].reverse().reduce((now, e) => now.slice(0, e.start) + e.insert + now.slice(e.end), text);
      const result = editText(state, () => edits);
      expect(toPlainText(result.state)).toBe(expected);
      expect(result.changes).toBe(edits.length);
    }
  });
});

describe("needsResend", () => {
  /** A server put back from a backup under an open window that sends only what it thinks is new. */
  function rewound() {
    const window = write(client(), p("a"));
    const backup = stateOf(window);
    textIn(window, 0).insert(1, "b");
    const confirmed = Y.encodeStateVector(window);
    textIn(window, 0).insert(2, "c");
    return { window, state: mergeUpdates(backup, diffFor(stateOf(window), confirmed)) };
  }

  it("asks the window that has the missing edits, until it sends them", () => {
    const { window, state } = rewound();
    expect(toPlainText(state)).toBe("a");
    expect(needsResend(state, Y.encodeStateVector(window))).toBe(true);
    const whole = mergeUpdates(state, stateOf(window));
    expect(needsResend(whole, Y.encodeStateVector(window))).toBe(false);
    expect(toPlainText(whole)).toBe("abc");
  });

  it("does not ask a window that cannot help, or one with unsent typing when nothing is missing", () => {
    const { window, state } = rewound();
    expect(needsResend(state, new Uint8Array())).toBe(false);
    const other = write(client(), p("From another device."));
    expect(needsResend(mergeUpdates(state, stateOf(other)), Y.encodeStateVector(other))).toBe(false);
    expect(needsResend(emptyState(), Y.encodeStateVector(window))).toBe(false);
  });

  it("asks when only a deletion is waiting for missing text", () => {
    const window = write(client(), p("a"));
    const backup = stateOf(window);
    textIn(window, 0).insert(1, "bcd");
    const confirmed = Y.encodeStateVector(window);
    textIn(window, 0).delete(1, 2);
    const state = mergeUpdates(backup, diffFor(stateOf(window), confirmed));
    expect(needsResend(state, Y.encodeStateVector(window))).toBe(true);
    expect(toPlainText(mergeUpdates(state, stateOf(window)))).toBe("ad");
  });

  it("keeps the waiting edits through later saves, replacements and a restore", () => {
    const { window, state } = rewound();
    const missing = diffFor(stateOf(window), Y.encodeStateVector(client(stateOf(write(client(), p("a"))))));
    const later = mergeUpdates(state, stateOf(write(client(state), p("Later."))));
    expect(toPlainText(mergeUpdates(later, missing))).toContain("abc");
    const edited = editText(later, (text) => (text === "Later." ? [{ start: 0, end: 5, insert: "Soon" }] : [])).state;
    expect(toPlainText(mergeUpdates(edited, missing))).toContain("abc");
    const restored = replaceContent(later, stateOf(write(client(), p("Other."))));
    expect(needsResend(restored, Y.encodeStateVector(window))).toBe(true);
  });
});

describe("hiddenText", () => {
  const restored = () => {
    const version = stateOf(write(client(), p("Old.")));
    const now = client(version);
    textIn(now, 0).insert(0, "Newer. ");
    const before = stateOf(now);
    return { before, server: replaceContent(before, version) };
  };

  it("finds words typed into a paragraph that another window removed", () => {
    const { before, server } = restored();
    const stale = client(before);
    textIn(stale, 0).insert(0, "Offline words. ");
    write(stale, p("A new paragraph."));
    expect(hiddenText(server, stateOf(stale))).toEqual({ text: ["Offline words. "], waiting: false });
    expect(hiddenText(before, stateOf(stale))).toEqual({ text: [], waiting: false });
    expect(hiddenText(mergeUpdates(server, stateOf(stale)), stateOf(stale))).toEqual({ text: [], waiting: false });
  });

  it("does not count words the writer removed in the same update", () => {
    const { before, server } = restored();
    const stale = client(before);
    textIn(stale, 0).insert(0, "Typed and gone. ");
    textIn(stale, 0).delete(0, 10);
    expect(hiddenText(server, stateOf(stale)).text).toEqual(["gone. "]);
    body(stale).delete(0, 1);
    expect(hiddenText(server, stateOf(stale)).text).toEqual([]);
  });

  it("says when words are waiting for earlier edits", () => {
    const window = write(client(), p("a"));
    const old = stateOf(window);
    textIn(window, 0).insert(1, "b");
    const vector = Y.encodeStateVector(window);
    textIn(window, 0).insert(2, "c");
    expect(hiddenText(old, diffFor(stateOf(window), vector))).toEqual({ text: [], waiting: true });
  });

});

describe("removesText", () => {
  const base = stateOf(write(client(), p("Opening."), p("He waited."), p("End.")));
  const phone = client(base);
  textIn(phone, 1).insert(10, " Unseen words.");
  const state = stateOf(phone);
  const removes = (window: Y.Doc) => removesText(state, stateOf(window), Y.encodeStateVector(window));

  it("counts only those its sender had not seen", () => {
    const laptop = client(base);
    body(laptop).delete(1, 1);
    expect(removes(laptop)).toBe(true);
    const informed = client(state);
    body(informed).delete(1, 1);
    expect(removes(informed)).toBe(false);
  });

  it("counts none when the paragraph stays, or the update only types, formats or comments", () => {
    const laptop = client(base);
    textIn(laptop, 1).delete(0, 10);
    textIn(laptop, 0).insert(0, "More. ");
    expect(removes(laptop)).toBe(false);
    const commenting = client(base);
    textIn(commenting, 1).format(0, 2, { "comment--aaaaaaaa": { id: "x" } });
    textIn(commenting, 1).format(0, 2, { "comment--aaaaaaaa": null });
    commenting.getMap("comments").set("x", "A remark");
    commenting.getMap("comments").delete("x");
    expect(removes(commenting)).toBe(false);
    expect(removesText(state, stateOf(commenting))).toBe(false);
  });

  it("counts every visible word when no state vector is given", () => {
    const informed = client(state);
    textIn(informed, 0).delete(0, 4);
    expect(removes(informed)).toBe(false);
    expect(removesText(state, stateOf(informed))).toBe(true);
  });

  it("refuses a damaged state vector", () => {
    const laptop = client(base);
    body(laptop).delete(1, 1);
    invalid(() => removesText(state, stateOf(laptop), new Uint8Array([250])));
  });
});

describe("appendText", () => {
  it("adds paragraphs at the end", () => {
    expect(toPlainText(appendText(stateOf(write(client(), p("One."))), ["Two.", "Three."]))).toBe("One.\n\nTwo.\n\nThree.");
  });

  it("leaves no empty line in front of the first words", () => {
    expect(toJSON(appendText(emptyState(), ["One."])).content).toMatchObject([{ content: [{ text: "One." }] }]);
  });
});
