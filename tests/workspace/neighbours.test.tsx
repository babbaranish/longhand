import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Neighbours } from "@/components/workspace/Page";
import { outline } from "@/lib/outline";
import { BOOK } from "./book";

describe("the links at the end of the text", () => {
  const links = (activeId: string) => {
    const html = renderToStaticMarkup(<Neighbours activeId={activeId} rows={outline(BOOK)} onOpen={vi.fn()} />);
    return [...html.matchAll(/(Previous|Next)<\/span><span[^>]*>([^<]*)/g)].map(([, way, label]) => `${way} ${label}`);
  };

  it("follow the reading order through scenes, and past parts and section headings", () => {
    expect(links("two")).toEqual(["Previous one", "Next a"]);
    expect(links("b")).toEqual(["Previous a", "Next three"]);
    expect(links("one")).toEqual(["Previous epigraph", "Next two"]);
  });

  it("stop at both ends of the book", () => {
    expect(links("epigraph")).toEqual(["Next one"]);
    expect(links("about")).toEqual(["Previous three"]);
  });
});
