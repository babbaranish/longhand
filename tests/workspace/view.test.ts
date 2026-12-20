import { describe, expect, it, vi } from "vitest";
import { createAddressBar, readAddress, TEXT, writeAddress, type Address } from "@/components/workspace/view";

describe("the workspace's address", () => {
  const addresses: Address[] = [
    { nodeId: null, draftId: null, view: TEXT },
    { nodeId: "n1", draftId: null, view: TEXT },
    { nodeId: "n1", draftId: "d2", view: { type: "outline" } },
    { nodeId: "n1", draftId: null, view: { type: "entry", kind: "character", id: "e1" } },
    { nodeId: null, draftId: null, view: { type: "entry", kind: "note", id: "e2" } },
    { nodeId: "n1", draftId: null, view: { type: "compare", left: "d1", right: "d2" } },
  ];
  it("comes back as it was written", () => {
    for (const address of addresses) expect(readAddress(writeAddress(address))).toEqual(address);
  });

  it("shows the text for anything it does not know", () => {
    const text = { nodeId: "n1", draftId: null, view: TEXT };
    for (const rest of ["", "&view=map", "&view=character", "&view=compare&left=d1", "&entry=e1", "&draft=../../goals"]) {
      expect(readAddress(`?node=n1${rest}`)).toEqual(text);
    }
    expect(readAddress("?draft=d2")).toEqual({ nodeId: null, draftId: null, view: TEXT });
  });
});

describe("createAddressBar", () => {
  /** A window with a history, as far as it is needed here. */
  function browser(path: string, search = "") {
    const entries = [{ pathname: path, search }];
    let at = 0;
    const heard = new Set<() => void>();
    const write = (url: string) => ({ pathname: url.split("?")[0], search: url.includes("?") ? `?${url.split("?")[1]}` : "" });
    const page = {
      get location() { return entries[at]; },
      history: {
        pushState: vi.fn((_: unknown, __: string, url: string) => void entries.splice(++at, Infinity, write(url))),
        replaceState: vi.fn((_: unknown, __: string, url: string) => void (entries[at] = write(url))),
      },
      addEventListener: (_: string, listener: () => void) => void heard.add(listener),
      removeEventListener: (_: string, listener: () => void) => void heard.delete(listener),
    };
    const move = (by: number) => {
      at += by;
      heard.forEach((listener) => listener());
    };
    return { page: page as unknown as Window, history: page.history, entries, back: () => move(-1), forward: () => move(1) };
  }

  it("tells at once, and again for Back and Forward", () => {
    const { page, back, forward } = browser("/projects/b");
    const bar = createAddressBar("/projects/b", "", page);
    const seen: string[] = [];
    const stop = bar.subscribe(() => seen.push(bar.get()));
    bar.go({ nodeId: "n1", draftId: null, view: TEXT });
    bar.go({ nodeId: "n1", draftId: null, view: { type: "outline" } });
    back();
    back();
    forward();
    expect(seen).toEqual(["?node=n1", "?node=n1&view=outline", "?node=n1", "", "?node=n1"]);
    stop();
    back();
    expect(seen).toHaveLength(5);
  });

  it("adds no step for what is already shown, and none when replacing", () => {
    const { page, history, entries } = browser("/projects/b", "?node=n1");
    const bar = createAddressBar("/projects/b", "?node=n1", page);
    bar.go({ nodeId: "n1", draftId: null, view: TEXT });
    expect(history.pushState).not.toHaveBeenCalled();
    bar.go({ nodeId: "n2", draftId: null, view: TEXT }, true);
    expect(entries).toHaveLength(1);
    expect(bar.get()).toBe("?node=n2");
  });

  it("keeps showing the same while the address is another page's, and leaves that one alone", () => {
    const { page, history, entries } = browser("/", "?x=1");
    const bar = createAddressBar("/projects/b", "?node=n1", page);
    expect(bar.get()).toBe("?node=n1");
    bar.go({ nodeId: "n2", draftId: null, view: TEXT });
    expect(history.pushState).not.toHaveBeenCalled();
    entries[0] = { pathname: "/projects/b", search: "?node=n3" };
    expect(bar.get()).toBe("?node=n3");
  });
});
