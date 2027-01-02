import { strFromU8 } from "fflate";
import { closedMatches } from "./closed-matches";
import { boundedUnzip } from "./unzip";

/**
 * A paragraph's text, or a table as rows of cell texts (a cell's paragraphs joined by "\n"). A
 * paragraph says, when it is one, that it is a heading (level 1–9) or an item of a list (its level
 * from 0), and in which text box it stands (counted from 1 in its part).
 */
export type DocxBlock =
  | { type: "paragraph"; text: string; heading?: number; list?: number; box?: number }
  | { type: "table"; rows: string[][] };

/** What a Word document says, in order: the body, and its headers and footers. */
export type DocxContent = { body: DocxBlock[]; headers: DocxBlock[]; footers: DocxBlock[] };

/*
 * WordprocessingML (ECMA-376 Part 1): text is in <w:t> inside runs inside paragraphs <w:p>;
 * tables are <w:tbl> → rows <w:tr> → cells <w:tc>, whose content is paragraphs again (17.4).
 * <w:tab/> and <w:br/>/<w:cr/> are a tab and a line break. <w:noBreakHyphen/> is a "-" (U+002D) at which
 * no line breaks (17.3.3.18); without it a discount "-50,00 €" read as 50,00 €. Not text a reader sees, so
 * left out: what is deleted (<w:del>, <w:delText>), field codes (<w:instrText>) and <w:softHyphen/>, which
 * only shows where a line breaks (17.3.3.29).
 * Ein Textfeld <w:txbxContent> steht mitten in einem Absatz und enthält selbst Absätze und Tabellen.
 * Ein Tag endet vor dem nächsten "<": Sonst wächst bei Tags ohne Ende die Suche mit dem Quadrat der Länge.
 */
const TOKEN =
  /<(\/?)w:(p|txbxContent|tbl|tr|tc|t|tab|br|cr|noBreakHyphen|sym|fldChar|pStyle|ilvl|numId)(?=[\s/>])[^<>]*?(\/?)>/g;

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
 * Die offenen Felder (<w:fldChar>, 17.16.18), je Feld ein Eintrag: ob die Stelle in seinem Code liegt. Ein Feld im Code
 * eines anderen gehört ganz zum Code. Ein Absatzende vergisst alle, damit nach einem Feld ohne Ende kein Vorzeichen
 * fehlt. Nur eine Liste, denn jedes Textfeld hat seine eigene, und eine Datei kann sehr viele Textfelder haben.
 */
type Fields = boolean[];

const insideCode = (open: Fields): boolean => open.at(-1) === true;
/** Ob eine Stelle zu einem Feld im Code eines anderen gehört, etwa zum Betrag, mit dem eine Formel rechnet. */
const insideNestedCode = (open: Fields): boolean => insideCode(open) && open.at(-2) === true;

const followField = (open: Fields, tag: string) => {
  const type = /\sw:fldCharType="(\w+)"/.exec(tag)?.[1];
  if (type === "begin") open.push(true);
  else if (type === "separate" && open.length > 0) open.splice(-1, 1, open.at(-2) === true);
  else if (type === "end") open.pop();
};

/**
 * Wie `join`, aber ohne zu kopieren: Aus Tabellen in Tabellen wird der Text der inneren sonst auf jeder Ebene neu
 * geschrieben.
 */
const joined = (texts: string[], separator: string): string =>
  texts.reduce((text, next, index) => (index === 0 ? next : text + separator + next), "");

const ALTERNATIVE = /(<\/?mc:(?:AlternateContent|Choice|Fallback)(?=[\s/>])[^<>]*>)/;

const READABLE = /<w:t(?:\s[^<>]*)?(?<!\/)>[^<]|<w:(?:tab|br|cr|noBreakHyphen|txbxContent)[\s/>]/;

/** Ob ein Stück etwas enthält, das hier gelesen wird: Text, seine Zeichen oder ein Textfeld. */
const isReadable = (xml: string): boolean =>
  READABLE.test(xml) || (xml.match(/<w:sym\s[^<>]*>/g) ?? []).some((tag) => symbolText(tag) !== "");

/**
 * Behält von jedem <mc:AlternateContent> (ECMA-376 Part 3) den ersten Zweig, den diese Datei lesen kann; die Norm
 * (9.3) wählt nach den Namensräumen in „Requires“. Ein Textfeld steht im <mc:Choice> und noch einmal im
 * <mc:Fallback>. Ein Emoji im <mc:Choice> ist ein <w16se:symEx> ohne Text ([MS-DOCX] 2.7.1.1), lesbar ist es nur im
 * <mc:Fallback>.
 */
const withoutAlternatives = (xml: string): string => {
  /** `outer`: ob schon das Element darum wegfällt; `taken`: ob ein Zweig gelesen ist. */
  const open: { outer: boolean; taken: boolean; dropped: boolean }[] = [];
  // Jedes zweite Stück ist ein Tag, wie in withoutDeleted.
  const kept = xml.split(ALTERNATIVE).filter((piece, index) => {
    const current = open.at(-1);
    if (index % 2 === 0) {
      if (current && !current.dropped && isReadable(piece)) current.taken = true;
      return !current?.dropped;
    }
    const closing = piece.startsWith("</");
    if (piece.endsWith("/>")) return false;
    if (!/^<\/?mc:Alt/.test(piece)) {
      if (current) current.dropped = current.outer || (!closing && current.taken);
    } else if (!closing) {
      const dropped = current?.dropped ?? false;
      open.push({ outer: dropped, taken: false, dropped });
    } else {
      open.pop();
      const around = open.at(-1);
      if (current?.taken && around) around.taken = true;
    }
    return false;
  });
  return kept.join("");
};

type Table = { rows: string[][]; cell: DocxBlock[] | null };
type Paragraph = Extract<DocxBlock, { type: "paragraph" }>;

type Part = { dropped: Set<DocxBlock>; boxes: number; deeper: number };

/**
 * So viele Textfelder dürfen ineinander offen sein, weit mehr als in einem echten Dokument. Was noch tiefer steht, zählt
 * zum innersten davon: Jedes offene braucht Speicher, und eine Datei kann Millionen davon haben.
 */
const MAX_OPEN_BOXES = 100;

/**
 * Was gerade offen ist: im Teil selbst und je Textfeld für sich, damit es den Absatz darum nicht stört.
 * `blocks` ist, wohin der Inhalt kommt; `part` gilt für den ganzen Teil: welche Absätze nicht zählen und wie
 * viele Textfelder es bisher sind, dazu, wie viele offene über MAX_OPEN_BOXES hinausgehen.
 */
const newScope = (blocks: DocxBlock[], part: Part, box?: number) => ({
  box,
  blocks,
  part,
  tables: [] as Table[],
  fields: [] as Fields,
  paragraph: null as Paragraph | null,
  style: undefined as string | undefined,
});
type Scope = ReturnType<typeof newScope>;

/** Where the next block goes: into the open cell, else to the scope's own; between cells there is no place. */
const targetOf = ({ tables, blocks }: Scope): DocxBlock[] => {
  const table = tables.at(-1);
  return table ? (table.cell ?? []) : blocks;
};

/** Der Absatz steht ab hier an seinem Platz, der Text kommt nach: So folgen ihm seine Textfelder. */
const startParagraph = (scope: Scope) => {
  scope.paragraph = { type: "paragraph", text: "", ...(scope.box === undefined ? {} : { box: scope.box }) };
  scope.style = undefined;
  targetOf(scope).push(scope.paragraph);
};

const finishParagraph = (scope: Scope, headings: Map<string, number>) => {
  const { paragraph, style } = scope;
  const heading = style === undefined ? undefined : (headings.get(style) ?? headingByName(style));
  if (paragraph && heading !== undefined) {
    paragraph.heading = heading;
    delete paragraph.list;
  }
  const target = targetOf(scope);
  if (paragraph?.text === "" && target.at(-1) !== paragraph) {
    // Ohne Text ist er die Leerzeile nach seinen Textfeldern: Sie trennt sie vom nächsten Absatz, etwa der Anschrift.
    scope.part.dropped.add(paragraph);
    target.push({ ...paragraph });
  }
  scope.paragraph = null;
};

/** What a block is as lines of a cell: a table inside it row by row, with tabs. */
const linesOf = (block: DocxBlock): string[] =>
  block.type === "paragraph" ? [block.text] : block.rows.map((row) => joined(row, "\t"));

/** Follows <w:tbl>, <w:tr> and <w:tc>. */
const followTable = (scope: Scope, tag: string, closing: boolean) => {
  const { tables, part } = scope;
  const table = tables.at(-1);
  if (tag === "tbl") {
    if (!closing) tables.push({ rows: [], cell: null });
    else if (tables.pop() && table) targetOf(scope).push({ type: "table", rows: table.rows });
  } else if (!table) return;
  else if (tag === "tr") {
    if (!closing) table.rows.push([]);
  } else if (!closing) table.cell = [];
  else {
    const cell = (table.cell ?? []).filter((block) => !part.dropped.has(block));
    table.rows.at(-1)?.push(joined(cell.flatMap(linesOf), "\n"));
    table.cell = null;
  }
};

/** Ein Textfeld beginnt: Sein Inhalt kommt dahin, wo er im innersten offenen stünde. */
const openBox = (scopes: Scope[], part: Part) => {
  const around = scopes.at(-1);
  if (!around) return;
  // Der erste Eintrag ist der Teil selbst.
  if (scopes.length > MAX_OPEN_BOXES) part.deeper += 1;
  else {
    part.boxes += 1;
    scopes.push(newScope(targetOf(around), part, part.boxes));
  }
};

/** Ein Textfeld endet. Ein tieferes hat den Absatz darum beendet: Was darin noch kommt, steht in einem neuen. */
const closeBox = (scopes: Scope[], part: Part) => {
  const scope = scopes.at(-1);
  if (part.deeper > 0) {
    part.deeper -= 1;
    if (scope && !scope.paragraph) startParagraph(scope);
  } else if (scopes.length > 1) scopes.pop();
};

/** The blocks of one part (document.xml, a header, a footer); `headings` from `headingStyles`. */
export const blocksOf = (part: string, headings: Map<string, number> = new Map()): DocxBlock[] => {
  const xml = withoutAlternatives(withoutDeleted(part));
  const state: Part = { dropped: new Set(), boxes: 0, deeper: 0 };
  const body = newScope([], state);
  const scopes = [body];
  let textFrom = -1;

  for (const match of xml.matchAll(TOKEN)) {
    const [whole, slash, tag = "", selfClosing] = match;
    const closing = slash !== "";
    const at = match.index ?? 0;
    const scope = scopes.at(-1) ?? body;
    const { paragraph, fields } = scope;
    const character = tag === "sym" ? symbolText(whole) : CHARACTERS[tag];
    if (tag === "t") {
      if (closing && textFrom >= 0 && paragraph && !insideNestedCode(fields))
        paragraph.text += unescapeXml(xml.slice(textFrom, at));
      textFrom = closing || selfClosing ? -1 : at + whole.length;
    } else if (tag === "p") {
      fields.splice(0);
      if (!closing) startParagraph(scope);
      if (closing || selfClosing) finishParagraph(scope, headings);
    } else if (tag === "txbxContent") {
      if (selfClosing) continue;
      if (closing) closeBox(scopes, state);
      else openBox(scopes, state);
    } else if (tag === "tbl" || tag === "tr" || tag === "tc") followTable(scope, tag, closing);
    else if (tag === "fldChar") followField(fields, whole);
    else if (!paragraph) continue;
    else if (tag === "pStyle") scope.style = valAttribute(whole);
    else if (tag === "ilvl") paragraph.list = Number(valAttribute(whole) ?? 0);
    // A numbering of 0 takes a list away (17.9.18); without <w:ilvl> an item is on level 0.
    else if (tag === "numId") {
      if (valAttribute(whole) === "0") delete paragraph.list;
      else paragraph.list ??= 0;
    } else if (character !== undefined && !closing && !insideCode(fields)) paragraph.text += character;
  }
  // Ein Absatz ohne Ende zählt nicht: Ab dort ist die Datei kaputt.
  for (const { paragraph } of scopes) if (paragraph) state.dropped.add(paragraph);
  return body.blocks.filter((block) => !state.dropped.has(block));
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
