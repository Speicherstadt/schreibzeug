import { strFromU8 } from "fflate";
import { closedMatches } from "./closed-matches";
import { boundedUnzip } from "./unzip";

/**
 * A paragraph's text, or a table as rows of cell texts (a cell's paragraphs joined by "\n"). A
 * paragraph says, when it is one, that it is a heading (level 1–9) or an item of a list (its level
 * from 0).
 */
export type DocxBlock =
  | { type: "paragraph"; text: string; heading?: number; list?: number }
  | { type: "table"; rows: string[][] };

/** What a Word document says, in order: the body, and its headers and footers. */
export type DocxContent = { body: DocxBlock[]; headers: DocxBlock[]; footers: DocxBlock[] };

/*
 * WordprocessingML (ECMA-376 Part 1): text is in <w:t> inside runs inside paragraphs <w:p>;
 * tables are <w:tbl> → rows <w:tr> → cells <w:tc>, whose content is paragraphs again (17.4).
 * <w:tab/> and <w:br/>/<w:cr/> are a tab and a line break. <w:noBreakHyphen/> is a "-" (U+002D) at which
 * no line breaks (17.3.3.18); without it a discount "-50,00 €" read as 50,00 €. Not text a reader sees, so
 * left out: what is deleted (<w:del>, <w:delText>), field codes (<w:instrText>) and <w:softHyphen/>, which
 * only shows where a line breaks (17.3.3.29). Attribute enthalten kein `<` (closed-matches.ts).
 */
const TOKEN =
  /<(\/?)w:(p|tbl|tr|tc|t|tab|br|cr|noBreakHyphen|sym|fldChar|pStyle|ilvl|numId)(?=[\s/>])[^<>]*?(\/?)>/g;

/**
 * Was ein <w:sym> (17.3.3.30) als Text heißt: Welches Zeichen gemeint ist, sagt nur die Schrift. Gelesen wird
 * allein das Minus von „Symbol“ (2D, auch als F02D; unicode.org, ADOBE/symbol.txt), als "-" wie das der
 * Tastatur, damit ein Betrag sein Vorzeichen behält. Alles andere, meist Bilder und Aufzählungszeichen, fällt weg.
 */
const symbolText = (tag: string): string =>
  /\sw:font="Symbol"/.test(tag) && /\sw:char="(?:F0|00)?2D"/i.test(tag) ? "-" : "";

/** The value of an element's w:val attribute. */
const valAttribute = (tag: string): string | undefined => /\sw:val="([^"]*)"/.exec(tag)?.[1];

/**
 * Heading levels by style id, from styles.xml: a paragraph style with an outline level
 * (<w:outlineLvl>, 17.3.1.20) is a heading of that level plus one. Word's own heading styles carry
 * one; a style named "heading n" or "Title" without one counts too.
 */
export const headingStyles = (stylesXml: string): Map<string, number> => {
  const levels = new Map<string, number>();
  for (const [style, attributes = ""] of closedMatches(
    stylesXml,
    /<w:style\b([^<>]*)>[\s\S]*?(<\/w:style>|$)/g,
  )) {
    const id = /w:styleId="([^"]*)"/.exec(attributes)?.[1];
    if (!id || !/w:type="paragraph"/.test(attributes)) continue;
    const outline = /<w:outlineLvl\b[^<>]*w:val="(\d)"/.exec(style)?.[1];
    const name = /<w:name\b[^<>]*w:val="([^"]*)"/.exec(style)?.[1]?.toLowerCase() ?? "";
    const level =
      outline !== undefined
        ? Number(outline) + 1
        : (/^heading (\d)$/.exec(name)?.[1] ?? (name === "title" ? "1" : null));
    if (level !== null && Number(level) <= 9) levels.set(id, Number(level));
  }
  return levels;
};

/** Without styles.xml: Word's ids for its heading styles, in English and German. */
const headingByName = (style: string): number | undefined => {
  const level = /^(?:heading|berschrift|überschrift)(\d)$/i.exec(style)?.[1];
  return level ? Number(level) : /^(?:title|titel)$/i.test(style) ? 1 : undefined;
};

const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&");

/** Die Tags von <w:del>, je bis zum nächsten "<", denn im Namen des Autors darf ein ">" stehen. */
const DELETION = /(<\/?w:del(?=[\s/>])[^<]*)/;

/** Ob ein Tag für sich steht (<w:del/>), ohne auf ein "/>" im Wert eines Attributs hereinzufallen. */
const isEmptyTag = (tag: string): boolean => /^[^>]*\/>/.test(tag.replace(/"[^"]*"|'[^']*'/g, ""));

/**
 * Lässt Gelöschtes samt Bindestrichen und Tabulatoren darin weg, ohne Ende bis zum Schluss; ein leeres
 * <w:del/> meint nur die Absatzmarke.
 */
const withoutDeleted = (xml: string): string => {
  const open: string[] = [];
  // Jedes zweite Stück ist ein Tag, denn DELETION steht in einer Gruppe.
  const kept = xml.split(DELETION).filter((piece, index) => {
    if (index % 2 === 0) return open.length === 0;
    if (piece.startsWith("</")) open.pop();
    else if (!isEmptyTag(piece)) open.push(piece);
    return false;
  });
  return kept.join("");
};

/** Was als leeres Element im Text steht. */
const CHARACTERS: Record<string, string> = { tab: "\t", br: "\n", cr: "\n", noBreakHyphen: "-" };

/**
 * Merkt sich über <w:fldChar> (17.16.18), ob eine Stelle in einem Feldcode liegt, je offenem Feld ein Eintrag.
 * Ein Feld im Code eines anderen gehört ganz zum Code. Ein Absatzende vergisst alles, damit nach einem Feld
 * ohne Ende kein Vorzeichen fehlt.
 */
const fieldCodes = () => {
  const open: boolean[] = [];
  return {
    inside: () => open.at(-1) === true,
    /** Ob eine Stelle zu einem Feld im Code eines anderen gehört, etwa zum Betrag, mit dem eine Formel rechnet. */
    nested: () => open.at(-1) === true && open.at(-2) === true,
    forget: () => open.splice(0),
    follow: (tag: string) => {
      const type = /\sw:fldCharType="(\w+)"/.exec(tag)?.[1];
      if (type === "begin") open.push(true);
      else if (type === "separate" && open.length > 0) open.splice(-1, 1, open.at(-2) === true);
      else if (type === "end") open.pop();
    },
  };
};

/**
 * Wie `join`, aber ohne zu kopieren: Aus Tabellen in Tabellen wird der Text der inneren sonst auf jeder Ebene neu
 * geschrieben.
 */
const joined = (texts: string[], separator: string): string =>
  texts.reduce((text, next, index) => (index === 0 ? next : text + separator + next), "");

type Table = { rows: string[][]; cell: string[] | null };

/** The blocks of one part (document.xml, a header, a footer); `headings` from `headingStyles`. */
export const blocksOf = (part: string, headings: Map<string, number> = new Map()): DocxBlock[] => {
  const xml = withoutDeleted(part);
  const blocks: DocxBlock[] = [];
  const tables: Table[] = [];
  const fields = fieldCodes();
  let paragraph: string | null = null;
  let style: string | undefined;
  let listLevel: number | undefined;
  let textFrom = -1;

  const finishParagraph = (text: string) => {
    const table = tables.at(-1);
    if (table?.cell) table.cell.push(text);
    else if (tables.length === 0) {
      const heading = style === undefined ? undefined : (headings.get(style) ?? headingByName(style));
      blocks.push({
        type: "paragraph",
        text,
        ...(heading === undefined ? {} : { heading }),
        ...(listLevel === undefined || heading !== undefined ? {} : { list: listLevel }),
      });
    }
    style = undefined;
    listLevel = undefined;
  };

  for (const match of xml.matchAll(TOKEN)) {
    const [whole, closing, tag, selfClosing] = match;
    const at = match.index ?? 0;
    const character = tag === "sym" ? symbolText(whole) : CHARACTERS[tag ?? ""];
    if (tag === "t") {
      if (closing && textFrom >= 0 && paragraph !== null && !fields.nested())
        paragraph += unescapeXml(xml.slice(textFrom, at));
      textFrom = closing || selfClosing ? -1 : at + whole.length;
    } else if (tag === "pStyle" && paragraph !== null) style = valAttribute(whole);
    else if (tag === "ilvl" && paragraph !== null) listLevel = Number(valAttribute(whole) ?? 0);
    // A numbering of 0 takes a list away (17.9.18); without <w:ilvl> an item is on level 0.
    else if (tag === "numId" && paragraph !== null)
      listLevel = valAttribute(whole) === "0" ? undefined : (listLevel ?? 0);
    else if (character !== undefined) {
      if (paragraph !== null && !closing && !fields.inside()) paragraph += character;
    } else if (tag === "fldChar") fields.follow(whole);
    else if (tag === "p") {
      fields.forget();
      if (selfClosing) finishParagraph("");
      else if (closing) {
        finishParagraph(paragraph ?? "");
        paragraph = null;
      } else paragraph = "";
    } else if (tag === "tbl") {
      if (!closing) tables.push({ rows: [], cell: null });
      else {
        const table = tables.pop();
        if (!table) continue;
        const outer = tables.at(-1);
        // A table inside a cell becomes lines of that cell.
        if (outer?.cell) outer.cell.push(...table.rows.map((row) => joined(row, "\t")));
        else if (!outer) blocks.push({ type: "table", rows: table.rows });
      }
    } else if (tag === "tr" && !closing) tables.at(-1)?.rows.push([]);
    else if (tag === "tc") {
      const table = tables.at(-1);
      if (!table) continue;
      if (!closing) table.cell = [];
      else {
        table.rows.at(-1)?.push(joined(table.cell ?? [], "\n"));
        table.cell = null;
      }
    }
  }
  return blocks;
};

const partsLike = (
  files: Record<string, Uint8Array>,
  pattern: RegExp,
  headings: Map<string, number>,
): DocxBlock[] =>
  Object.keys(files)
    .filter((path) => pattern.test(path))
    .sort()
    .flatMap((path) => blocksOf(strFromU8(files[path] ?? new Uint8Array()), headings));

/** The text of a .docx: its body, headers and footers, as paragraphs and tables. */
export const docxContent = (docx: Uint8Array): DocxContent => {
  const files = boundedUnzip(docx, (name) => name.startsWith("word/") && name.endsWith(".xml"));
  const styles = files["word/styles.xml"];
  const headings = styles ? headingStyles(strFromU8(styles)) : new Map<string, number>();
  return {
    body: partsLike(files, /^word\/document\.xml$/, headings),
    headers: partsLike(files, /^word\/header\d*\.xml$/, headings),
    footers: partsLike(files, /^word\/footer\d*\.xml$/, headings),
  };
};
