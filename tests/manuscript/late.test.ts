import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { placeLateWords, type LateVersion } from "@/server/manuscript/late";
import { diffFor, hiddenText, mergeUpdates, removesText, replaceContent, toPlainText } from "@/server/manuscript/yjs";
import { body, client, el, p, stateOf, textIn, write } from "./helpers";

/** Stands in for the server: the stored state and the versions a late save may use, newest first. */
class Server {
  versions: LateVersion[] = [];
  constructor(public state: Uint8Array) {}
  restore(version: Uint8Array) {
    this.versions.unshift({ id: `restore${this.versions.length}`, state: this.state, reusable: false });
    this.state = replaceContent(this.state, version);
  }
  /** The same steps as syncDocument. */
  receive(update: Uint8Array, stateVector?: Uint8Array) {
    const before = this.state;
    this.state = mergeUpdates(before, update);
    if (this.state === before) return;
    if (stateVector && removesText(before, update, stateVector)) this.versions.unshift({ id: `late${this.versions.length}`, state: before, reusable: true });
    const words = hiddenText(before, update).text;
    if (words.length === 0) return;
    const late = placeLateWords({ words, after: this.state, update, versions: this.versions });
    const known = this.versions.find((v) => v.id === late.id);
    if (known) known.state = late.state;
    else this.versions.unshift({ id: `late${this.versions.length}`, state: late.state, reusable: true });
  }
  save(window: Y.Doc) {
    this.receive(stateOf(window), Y.encodeStateVector(window));
    Y.applyUpdate(window, this.state);
  }
  get late() {
    return this.versions.filter((v) => v.reusable).map((v) => toPlainText(v.state));
  }
}

describe("placeLateWords", () => {
  const old = stateOf(write(client(), p("The old paragraph.")));
  const rewritten = () => {
    const doc = client(old);
    textIn(doc, 0).insert(4, "much rewritten ");
    return stateOf(doc);
  };

  it("keeps a late edit in the paragraph it was typed into", () => {
    const server = new Server(rewritten());
    const stale = client(server.state);
    server.restore(old);
    textIn(stale, 0).insert(4, "offline and ");
    server.receive(stateOf(stale));
    expect(toPlainText(server.state)).toBe("The old paragraph.");
    expect(server.late).toEqual(["The offline and much rewritten old paragraph."]);
  });

  it("adds several late saves of one device to one version", () => {
    const server = new Server(rewritten());
    const stale = client(server.state);
    server.restore(old);
    for (const words of ["one ", "two ", "three "]) {
      const sent = Y.encodeStateVector(stale);
      textIn(stale, 0).insert(4, words);
      const update = diffFor(stateOf(stale), sent);
      server.receive(update);
      server.receive(update); // the same save again, after a lost answer
    }
    expect(server.late).toEqual(["The three two one much rewritten old paragraph."]);
  });

  it("finds the right paragraph after two restores in a row", () => {
    const server = new Server(rewritten());
    const stale = client(server.state);
    server.restore(old);
    server.restore(stateOf(write(client(), p("Something else."))));
    textIn(stale, 0).insert(4, "offline and ");
    server.receive(stateOf(stale));
    expect(server.late).toEqual(["The offline and much rewritten old paragraph."]);
  });

  it("keeps the words even when no version has their paragraph", () => {
    const server = new Server(old);
    const stale = client(old);
    const other = write(client(old), p("Still here."));
    body(other).delete(0, 1);
    server.receive(stateOf(other));
    for (const words of ["Lost one. ", "Lost two. "]) {
      const sent = Y.encodeStateVector(stale);
      textIn(stale, 0).insert(0, words);
      server.receive(diffFor(stateOf(stale), sent));
    }
    expect(server.late).toEqual(["Still here.\n\nLost one. \n\nLost two. "]);
  });

  it("keeps nothing when every late word is visible", () => {
    const server = new Server(rewritten());
    const stale = client(server.state);
    server.restore(old);
    write(stale, p("A new paragraph."));
    server.receive(stateOf(stale));
    expect(server.late).toEqual([]);
    expect(toPlainText(server.state)).toContain("A new paragraph.");
  });
});

describe("a paragraph removed on one device while another types in it", () => {
  const base = stateOf(write(client(), p("Opening."), p("He waited."), p("End.")));
  const changes: Record<string, (laptop: Y.Doc) => void> = {
    "made a heading": (laptop) => {
      body(laptop).delete(1, 1);
      body(laptop).insert(1, [el("heading", [new Y.XmlText("He waited.")])]);
    },
    "put in a quote": (laptop) => {
      body(laptop).delete(1, 1);
      body(laptop).insert(1, [el("blockquote", [p("He waited.")])]);
    },
    "joined to the one before": (laptop) => {
      body(laptop).delete(1, 1);
      textIn(laptop, 0).insert(8, " He waited.");
    },
  };

  describe.each(Object.keys(changes))("%s", (name) => {
    it.each(["phone", "laptop"])("keeps the sentence when the %s saves first", (first) => {
      const server = new Server(base);
      const phone = client(base);
      const laptop = client(base);
      textIn(phone, 1).insert(10, " The bell rang.");
      changes[name](laptop);
      const order = first === "phone" ? [phone, laptop] : [laptop, phone];
      for (const window of [...order, ...order]) server.save(window);
      expect(toPlainText(server.state)).not.toContain("The bell rang.");
      expect(server.late).toHaveLength(1);
      expect(server.late[0]).toContain("The bell rang.");
    });
  });

  it("makes no version when a device removes words it had seen", () => {
    const server = new Server(base);
    const phone = client(base);
    const laptop = client(base);
    textIn(phone, 1).insert(10, " The bell rang.");
    server.save(phone);
    server.save(laptop);
    body(laptop).delete(1, 1);
    server.save(laptop);
    expect(server.late).toEqual([]);
  });

  it("keeps the words of both devices when each removed the other's paragraph", () => {
    const server = new Server(base);
    const phone = client(base);
    const laptop = client(base);
    textIn(phone, 1).insert(10, " From the phone.");
    body(phone).delete(0, 1);
    textIn(laptop, 0).insert(8, " From the laptop.");
    body(laptop).delete(1, 1);
    server.save(phone);
    server.save(laptop);
    expect(server.late.join()).toContain("From the phone.");
    expect(server.late.join()).toContain("From the laptop.");
  });
});

describe("a second late save", () => {
  it("does not erase the first from its version", () => {
    const start = stateOf(write(client(), p("First."), p("Second."), p("End.")));
    const old = client(start);
    body(old).delete(0, 1);
    const server = new Server(start);
    const stale = client(start);
    // A restore removes the first paragraph while a late sentence is on its way.
    server.restore(stateOf(old));
    textIn(stale, 0).insert(6, " Late one.");
    server.save(stale);
    expect(server.late).toEqual(["First. Late one.\n\nSecond.\n\nEnd."]);

    // An ordinary edit on another device removes the second one, while the same device types in it.
    const other = client(server.state);
    body(other).delete(0, 1);
    server.save(other);
    textIn(stale, 0).insert(7, " Late two.");
    server.save(stale);

    expect(server.late.some((text) => text.includes("Late one."))).toBe(true);
    expect(server.late.some((text) => text.includes("Late two."))).toBe(true);
    expect(server.late).toHaveLength(2);
  });
});
