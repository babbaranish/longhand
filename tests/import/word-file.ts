import { strToU8, zipSync } from "fflate";

const W = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const t = (text: string, look = "") => `<w:r w:rsidR="00A1"><w:rPr><w:rFonts w:ascii="Garamond"/>${look}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
export const p = (inner: string, look = "") => `<w:p w14:paraId="1" w:rsidR="00A1"><w:pPr>${look}</w:pPr>${inner}</w:p>`;
export const styled = (style: string, text: string) => p(t(text), `<w:pStyle w:val="${style}"/>`);

const style = (id: string, name: string, inner = "", type = "paragraph") =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${inner}</w:style>`;

/** Ids as German Word writes them: only the names stay English. */
export const STYLES = [
  style("Standard", "Normal"),
  style("Titel", "Title", "<w:rPr><w:b/></w:rPr>"),
  style("berschrift1", "heading 1", '<w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr>'),
  style("berschrift2", "heading 2", '<w:basedOn w:val="berschrift1"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr>'),
  style("ChapterHead", "My chapters", '<w:basedOn w:val="berschrift1"/>'),
  style("Thoughts", "Thoughts", "<w:rPr><w:i/></w:rPr>"),
  style("Emphasis", "Emphasis", "<w:rPr><w:i/></w:rPr>", "character"),
  style("Hyperlink", "Hyperlink", '<w:rPr><w:u w:val="single"/></w:rPr>', "character"),
  style("Zitat", "Quote"),
  style("Verzeichnis1", "toc 1"),
  style("RingA", "Ring A", '<w:basedOn w:val="RingB"/>'),
  style("RingB", "Ring B", '<w:basedOn w:val="RingA"/>'),
].join("");

const level = (n: number, format: string, start = 1) => `<w:lvl w:ilvl="${n}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/></w:lvl>`;
export const NUMBERING =
  `<w:abstractNum w:abstractNumId="0">${level(0, "bullet")}${level(1, "decimal")}</w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="1">${level(0, "decimal")}</w:abstractNum>` +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
  '<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>';

/** A .docx as Word lays it out, with `body` as its text. */
export function wordFile(body: string, { links = "", extra = {} }: { links?: string; extra?: Record<string, Uint8Array> } = {}): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(`${XML}<Types/>`),
    "_rels/.rels": strToU8(`${XML}<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/document.xml": strToU8(`${XML}<w:document ${W}><w:body>${body}<w:sectPr w:rsidR="00A1"><w:pgSz w:w="12240"/></w:sectPr></w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8(
      `${XML}<Relationships><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="/word/numbering.xml"/>${links}</Relationships>`,
    ),
    "word/styles.xml": strToU8(`${XML}<w:styles ${W}>${STYLES}</w:styles>`),
    "word/numbering.xml": strToU8(`${XML}<w:numbering ${W}>${NUMBERING}</w:numbering>`),
    ...extra,
  });
}

export const link = (id: string, target: string) => `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${target}" TargetMode="External"/>`;
