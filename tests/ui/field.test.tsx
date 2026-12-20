import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";

/** The words the control is described by, in order. */
function described(html: string): string[] {
  const ids = /aria-describedby="([^"]*)"/.exec(html)?.[1].split(" ") ?? [];
  return ids.map((id) => {
    const at = html.indexOf(`id="${id}"`);
    expect(at, id).toBeGreaterThan(-1);
    return html.slice(html.indexOf(">", at) + 1, html.indexOf(/<p/.test(html.slice(html.lastIndexOf("<", at), at)) ? "</p>" : "</span>", at)).replace(/<[^>]*>/g, "");
  });
}

describe("Field", () => {
  it("links the error and the hint to the control and marks it as wrong", () => {
    const html = renderToStaticMarkup(<Field label="Title" hint="Shown on the cover." error="Needs a name."><Input /></Field>);
    expect(described(html)).toEqual(["Needs a name.", "Shown on the cover."]);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
  });

  it("keeps the label's words to the label alone when required or right", () => {
    const html = renderToStaticMarkup(<Field label="Title" required valid><Input /></Field>);
    expect(html).toMatch(/<label[^>]*>Title<\/label>/);
    expect(html).toContain('aria-required="true"');
    expect(described(html)).toEqual(["Looks right"]);
    // A wrong field is never also right.
    expect(renderToStaticMarkup(<Field label="Title" valid error="Needs a name."><Input /></Field>)).not.toContain("Looks right");
  });

  it("counts characters only near the limit, and past it", () => {
    const draw = (length: number) =>
      described(renderToStaticMarkup(<Field label="Title" maxLength={300}><Input value={"a".repeat(length)} readOnly /></Field>));
    expect(draw(269)).toEqual([]);
    expect(draw(270)).toEqual(["30 left"]);
    expect(draw(302)).toEqual(["2 too many"]);
  });
});
