/** Enough of DOMParser to read well-formed XML in Node. Browsers bring the real one. */
interface FakeElement {
  nodeType: number;
  nodeName: string;
  childNodes: FakeElement[];
  textContent: string;
  getAttribute(name: string): string | null;
}

const decode = (text: string) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function element(nodeName: string, attributes: string): FakeElement {
  const values = new Map([...attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [name, decode(a ?? b)]));
  return {
    nodeType: 1,
    nodeName,
    childNodes: [],
    get textContent(): string {
      return this.childNodes.map((node) => node.textContent).join("");
    },
    getAttribute: (name) => values.get(name) ?? null,
  };
}

const textNode = (value: string): FakeElement => ({ nodeType: 3, nodeName: "#text", childNodes: [], textContent: value, getAttribute: () => null });

export class FakeDOMParser {
  parseFromString(xml: string) {
    const root = element("#document", "");
    const open = [root];
    let broken = false;
    for (const [token, closing, name, attributes, alone] of xml.matchAll(/<\?[^]*?\?>|<!--[^]*?-->|<(\/?)([\w:.-]+)((?:[^"'<>/]|"[^"]*"|'[^']*'|\/(?!>))*)(\/?)>|[^<]+|</g)) {
      const parent = open[open.length - 1];
      if (name && closing) broken ||= open.pop()?.nodeName !== name || open.length === 0;
      else if (name) {
        const node = element(name, attributes);
        parent.childNodes.push(node);
        if (!alone) open.push(node);
      } else if (token === "<") broken = true;
      else if (!token.startsWith("<") && open.length > 1) parent.childNodes.push(textNode(decode(token)));
      if (broken) break;
    }
    broken ||= open.length !== 1 || root.childNodes.length !== 1;
    return { documentElement: root.childNodes[0], getElementsByTagName: () => (broken ? [root] : []) };
  }
}
