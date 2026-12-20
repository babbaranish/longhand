import { describe, expect, it } from "vitest";
import { cleanPasted, safeHref } from "@/lib/editor/paste";
import { readHtml } from "./html";

const clean = (html: string) => cleanPasted(readHtml(html));

describe("cleanPasted", () => {
  it("keeps paragraphs and emphasis and drops everything decorative", () => {
    expect(
      clean(
        '<p class="x" style="color:red;font-family:Papyrus;text-align:right">One <font color="red"><b>bold</b></font> <i>and</i> <u>under</u> <s>gone</s></p>',
      ),
    ).toBe("<p>One <strong>bold</strong> <em>and</em> <u>under</u> <s>gone</s></p>");
  });

  it("drops scripts, styles, frames and images", () => {
    expect(
      clean(
        '<style>p{color:red}</style><p onclick="x()">Safe<script>alert(1)</script><img src="https://evil.example/p.gif" onerror="x()"></p><iframe src="https://evil.example"></iframe><svg><text>no</text></svg>',
      ),
    ).toBe("<p>Safe</p>");
  });

  it("drops empty filler paragraphs", () => {
    expect(clean("<p>One</p><p>&nbsp;</p><p><br></p><div><b> </b></div><p>Two</p>")).toBe("<p>One</p><p>Two</p>");
  });

  it("understands Google Docs", () => {
    expect(
      clean(
        '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400;font-style:normal">Plain </span><span style="font-weight:400;font-style:italic">slanted</span><span style="font-weight:700"> heavy</span></p><br><p dir="ltr"><span>Next</span></p></b><br class="Apple-interchange-newline">',
      ),
    ).toBe("<p>Plain <em>slanted</em><strong> heavy</strong></p><p>Next</p>");
  });

  it("understands Word, including lists it writes as paragraphs", () => {
    const item = (text: string, level: number, marker: string) =>
      `<p class=MsoListParagraph style='margin-left:.5in;mso-list:l0 level${level} lfo1'><!--[if !supportLists]--><span style='font-family:Symbol;mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><!--[endif]-->${text}<o:p></o:p></p>`;
    expect(
      clean(
        `<p class=MsoNormal><span style='mso-tab-count:1'>&nbsp;&nbsp; </span>It was\nlate.<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>${item("One", 1, "1.")}${item("Inner", 2, "·")}${item("Two", 1, "2.")}<p class=MsoNormal>End</p>`,
      ),
    ).toBe("<p>It was\nlate.</p><ol><li><p>One</p><ul><li><p>Inner</p></li></ul></li><li><p>Two</p></li></ol><p>End</p>");
  });

  it("keeps lists, and tucks a list that sits beside its item back inside it", () => {
    expect(clean("<ul><li>One</li><ul><li>Inner</li></ul><li><p>Two</p></li></ul>")).toBe(
      "<ul><li><p>One</p><ul><li><p>Inner</p></li></ul></li><li><p>Two</p></li></ul>",
    );
    expect(clean('<ol start="3"><li>Three</li></ol>')).toBe('<ol start="3"><li><p>Three</p></li></ol>');
  });

  it("keeps text that sits in a list but outside its items, as items of its own", () => {
    expect(clean("<ul>Loose <b>words</b><li>One</li>\n<li>Two</li><p>After</p></ul>")).toBe(
      "<ul><li><p>Loose <strong>words</strong></p></li><li><p>One</p></li><li><p>Two</p></li><li><p>After</p></li></ul>",
    );
    expect(clean("<ol><div><li>Wrapped</li></div><script>x()</script></ol>")).toBe("<ol><li><p>Wrapped</p></li></ol>");
  });

  it("clamps headings to three levels and keeps quotes and scene breaks", () => {
    expect(clean("<h1>A</h1><h3>B</h3><h6>C</h6><blockquote><p>Q</p></blockquote><hr>")).toBe(
      "<h1>A</h1><h3>B</h3><h3>C</h3><blockquote><p>Q</p></blockquote><hr>",
    );
  });

  it("keeps safe links only, without their underline", () => {
    expect(clean('<p><a href="https://a.example/?a=1&amp;b=2" onclick="x()"><u>yes</u></a></p>')).toBe(
      '<p><a href="https://a.example/?a=1&amp;b=2">yes</a></p>',
    );
    expect(clean('<p><a href="java\nscript:alert(1)">no</a> <a href="/relative">no</a></p>')).toBe("<p>no no</p>");
  });

  it("keeps one line break and turns two into a new paragraph", () => {
    expect(clean("<p>a<br>b<br><br><em>c</em><br></p>")).toBe("<p>a<br>b</p><p><em>c</em></p>");
  });

  it("reads lines as paragraphs where the source keeps them, as in a copied text file", () => {
    expect(clean('<pre>One\n\nTwo\nthree</pre>')).toBe("<p>One</p><p>Two<br>three</p>");
  });

  it("gives loose text and table cells paragraphs of their own", () => {
    expect(clean("loose <b>text</b><div>block<div>inner</div></div>")).toBe(
      "<p>loose <strong>text</strong></p><p>block</p><p>inner</p>",
    );
    expect(clean("<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>")).toBe("<p>a</p><p>b</p>");
  });

  it("never lets pasted text become markup", () => {
    expect(clean("<p>1 &lt; 2 &amp;&amp; &lt;img src=x&gt;</p>")).toBe("<p>1 &lt; 2 &amp;&amp; &lt;img src=x&gt;</p>");
  });
});

describe("safeHref", () => {
  it("completes what a writer types", () => {
    expect(safeHref("example.com/page")).toBe("https://example.com/page");
    expect(safeHref(" https://example.com ")).toBe("https://example.com");
    expect(safeHref("me@example.com")).toBe("mailto:me@example.com");
    expect(safeHref("example.com:8080")).toBe("https://example.com:8080");
  });
  it("refuses everything else", () => {
    for (const bad of ["", "javascript:alert(1)", "data:text/html,x", "file:///etc", "two words", "//x.example", "nodots"])
      expect(safeHref(bad)).toBeNull();
  });
});
