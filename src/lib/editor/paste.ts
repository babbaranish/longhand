/** The few DOM members the cleaning reads, so that it can be tested without a browser. */
export interface HtmlNode {
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<HtmlNode>;
  getAttribute?(name: string): string | null;
}

interface Style {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  href?: string;
  /** line breaks in the source count, as in <pre> */
  lines?: boolean;
}

type Item = { kind: "item"; html: string; level: number; ordered: boolean };
type Piece = { kind: "text"; text: string; style: Style } | { kind: "break" } | { kind: "block"; html: string } | Item;

const SKIP = new Set(
  "#comment script style title head meta link noscript template iframe object embed svg math canvas video audio img picture textarea select button input".split(" "),
);
const BLOCK = new Set(
  "p div section article aside main header footer nav address figure figcaption table thead tbody tfoot tr td th caption pre dl dt dd details summary form fieldset center li".split(" "),
);

const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s]+$/i;
export const isSafeLink = (href: unknown): href is string => typeof href === "string" && SAFE_LINK.test(href);

/** Completes an address a writer typed. Null when it cannot be a web or email address. */
export function safeHref(typed: string): string | null {
  const href = typed.trim();
  if (isSafeLink(href)) return href;
  if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(href)) return `mailto:${href}`;
  return /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[:/?#]\S*)?$/u.test(href) ? `https://${href}` : null;
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function css(node: HtmlNode, property: string): string {
  const style = node.getAttribute?.("style") ?? "";
  return (new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i").exec(style)?.[1] ?? "").trim().toLowerCase();
}

function styleOf(node: HtmlNode, name: string, inherited: Style): Style {
  const style = { ...inherited };
  if (name === "b" || name === "strong") style.bold = true;
  if (name === "i" || name === "em" || name === "cite" || name === "dfn") style.italic = true;
  if (name === "u" || name === "ins") style.underline = true;
  if (name === "s" || name === "strike" || name === "del") style.strike = true;
  if (name === "pre") style.lines = true;
  if (name === "a") {
    const href = node.getAttribute?.("href")?.trim();
    if (isSafeLink(href)) style.href = href;
  }

  const weight = css(node, "font-weight");
  if (/^(?:bold|[6-9]\d\d)/.test(weight)) style.bold = true;
  else if (/^(?:normal|lighter|[1-5]\d\d)/.test(weight)) style.bold = false;
  const slant = css(node, "font-style");
  if (/^(?:italic|oblique)/.test(slant)) style.italic = true;
  else if (slant === "normal") style.italic = false;
  const decoration = css(node, "text-decoration(?:-line)?");
  if (decoration.includes("underline")) style.underline = true;
  if (decoration.includes("line-through")) style.strike = true;
  const space = css(node, "white-space");
  if (space) style.lines = space.startsWith("pre");
  return style;
}

function inline(text: string, style: Style): string {
  let html = escape(text);
  if (style.strike) html = `<s>${html}</s>`;
  if (style.underline && !style.href) html = `<u>${html}</u>`;
  if (style.italic) html = `<em>${html}</em>`;
  if (style.bold) html = `<strong>${html}</strong>`;
  return style.href ? `<a href="${escape(style.href)}">${html}</a>` : html;
}

/** Turns a flat run of items with levels, which is how Word writes lists, into nested lists. */
function nest(items: Item[]): string {
  const { level, ordered } = items[0];
  let body = "";
  let at = 0;
  while (at < items.length && items[at].level <= level && items[at].ordered === ordered) {
    let end = at + 1;
    while (end < items.length && items[end].level > level) end++;
    body += `<li>${items[at].html}${end > at + 1 ? nest(items.slice(at + 1, end)) : ""}</li>`;
    at = end;
  }
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${body}</${tag}>${at < items.length ? nest(items.slice(at)) : ""}`;
}

/** Wraps loose text in `tag`, drops what is empty, and starts a new paragraph at a double line break. */
function group(pieces: Piece[], tag: string): string {
  let html = "";
  let run: Exclude<Piece, { kind: "block" } | Item>[] = [];
  let items: Item[] = [];

  const endItems = () => {
    if (items.length > 0) html += nest(items);
    items = [];
  };
  const endRun = () => {
    while (run.at(-1)?.kind === "break") run.pop();
    const last = run.length - 1;
    const text = run
      .map((piece, i) => {
        if (piece.kind === "break") return "<br>";
        const start = i === 0 ? piece.text.trimStart() : piece.text;
        return inline(i === last ? start.trimEnd() : start, piece.style);
      })
      .join("");
    if (run.length > 0) {
      endItems();
      html += `<${tag}>${text}</${tag}>`;
    }
    run = [];
  };

  for (const piece of pieces) {
    if (piece.kind === "text") {
      // trim() also drops no-break spaces, which Word and Google Docs use to fill empty lines.
      const blank = piece.text.trim() === "";
      if (!blank || (run.length > 0 && run.at(-1)?.kind !== "break")) run.push(piece);
    } else if (piece.kind === "break") {
      while (run.length > 0) {
        const last = run[run.length - 1];
        if (last.kind === "text" && last.text.trim() === "") run.pop();
        else break;
      }
      if (run.at(-1)?.kind === "break") endRun();
      else if (run.length > 0) run.push(piece);
    } else if (piece.kind === "item") {
      endRun();
      items.push(piece);
    } else if (piece.html) {
      endRun();
      endItems();
      html += piece.html;
    }
  }
  // A trailing blank is not a paragraph.
  while (run.length > 0) {
    const last = run[run.length - 1];
    if (last.kind === "break" || last.text.trim() === "") run.pop();
    else break;
  }
  endRun();
  endItems();
  return html;
}

function list(node: HtmlNode, name: string, style: Style): string {
  const items: string[] = [];
  let loose: HtmlNode[] = [];
  const addItem = (from: HtmlNode, itemStyle: Style) => {
    const html = group(piecesOf(from, itemStyle), "p");
    if (html) items.push(html);
  };
  const endLoose = () => {
    addItem({ nodeName: "li", nodeValue: null, childNodes: loose }, style);
    loose = [];
  };
  for (const child of Array.from(node.childNodes)) {
    const childName = child.nodeName.toLowerCase();
    if (childName === "li") {
      endLoose();
      addItem(child, styleOf(child, childName, style));
    } else if (childName === "ul" || childName === "ol") {
      endLoose();
      const inner = list(child, childName, style);
      if (items.length > 0) items[items.length - 1] += inner;
      else if (inner) items.push(inner);
    } else loose.push(child);
  }
  endLoose();
  if (items.length === 0) return "";
  const start = Number(node.getAttribute?.("start"));
  const open = name === "ol" && Number.isInteger(start) && start > 1 ? `<ol start="${start}">` : `<${name}>`;
  return `${open}${items.map((item) => `<li>${item}</li>`).join("")}</${name}>`;
}

/** The bullet or number Word writes into the text of a list paragraph. */
function wordMarker(node: HtmlNode): string {
  for (const child of Array.from(node.childNodes)) {
    if (css(child, "mso-list") === "ignore") return textOf(child);
    const inner = wordMarker(child);
    if (inner) return inner;
  }
  return "";
}

const textOf = (node: HtmlNode): string =>
  node.nodeName === "#text" ? (node.nodeValue ?? "") : Array.from(node.childNodes).map(textOf).join("");

function piecesOf(node: HtmlNode, style: Style): Piece[] {
  return Array.from(node.childNodes).flatMap((child): Piece[] => {
    const name = child.nodeName.toLowerCase();
    if (name === "#text") {
      const text = child.nodeValue ?? "";
      if (!style.lines) return [{ kind: "text", text, style }];
      return text
        .split(/\r?\n/)
        .flatMap((line, i): Piece[] => [...(i > 0 ? [{ kind: "break" as const }] : []), { kind: "text", text: line, style }]);
    }
    if (name === "br") return [{ kind: "break" }];
    if (name === "hr") return [{ kind: "block", html: "<hr>" }];
    if (SKIP.has(name) || css(child, "display") === "none" || css(child, "mso-list") === "ignore") return [];

    if (/^h[1-6]$/.test(name)) {
      // A heading is already heavy. Keep bold only where part of it was made bold.
      const pieces = piecesOf(child, { ...styleOf(child, name, style), bold: false });
      return [{ kind: "block", html: group(pieces, `h${Math.min(3, Number(name[1]))}`) }];
    }
    const inner = styleOf(child, name, style);
    if (name === "ul" || name === "ol") return [{ kind: "block", html: list(child, name, inner) }];
    if (name === "blockquote") {
      const html = group(piecesOf(child, inner), "p");
      return [{ kind: "block", html: html && `<blockquote>${html}</blockquote>` }];
    }
    if (!BLOCK.has(name)) return piecesOf(child, inner);

    const html = group(piecesOf(child, inner), "p");
    const level = /\blevel(\d+)/.exec(css(child, "mso-list"))?.[1];
    if (level && html) {
      return [{ kind: "item", html, level: Number(level), ordered: /^\s*\(?[\da-z]{1,5}[.)]/i.test(wordMarker(child)) }];
    }
    return [{ kind: "block", html }];
  });
}

/** Rebuilds pasted HTML from nothing but paragraphs, headings, lists, quotes, emphasis and safe links. */
export function cleanPasted(body: HtmlNode): string {
  return group(piecesOf(body, {}), "p");
}

/** Text copied from this editor is left as it is: the schema drops anything that does not belong. */
export function cleanPastedHtml(html: string): string {
  if (/\sdata-pm-slice=/.test(html)) return html;
  return cleanPasted(new DOMParser().parseFromString(html, "text/html").body);
}
