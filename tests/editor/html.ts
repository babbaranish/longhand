import type { HtmlNode } from "@/lib/editor/paste";

const VOID = new Set(["br", "img", "hr", "meta", "link"]);
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-z][\w:]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+/gi;
const decode = (s: string) =>
  s.replace(/&nbsp;/g, "\u00a0").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** Reads well-formed HTML into the few DOM members cleanPasted uses. Browsers do this with DOMParser. */
export function readHtml(html: string): HtmlNode {
  type Draft = HtmlNode & { childNodes: HtmlNode[] };
  const element = (name: string, attributes = ""): Draft => ({
    nodeName: name.toUpperCase(),
    nodeValue: null,
    childNodes: [],
    getAttribute: (wanted) => {
      const found = new RegExp(`(?:^|\\s)${wanted}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attributes);
      return found ? decode(found[1] ?? found[2] ?? found[3]) : null;
    },
  });
  const open = [element("body")];
  for (const [token, closing, name, attributes] of html.matchAll(TOKEN)) {
    const parent = open[open.length - 1];
    if (!name) parent.childNodes.push({ nodeName: token.startsWith("<!--") ? "#comment" : "#text", nodeValue: decode(token), childNodes: [] });
    else if (closing) open.pop();
    else {
      const node = element(name, attributes);
      parent.childNodes.push(node);
      if (!VOID.has(name.toLowerCase())) open.push(node);
    }
  }
  return open[0];
}
