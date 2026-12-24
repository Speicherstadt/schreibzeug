/*
 * LibreOffice (24.2 geprüft) öffnet eine .docx nicht, in der nach einem Inhaltssteuerelement um ganze
 * Absätze ohne Text eine Kommentarmarke kommt, bevor wieder Text kommt (#477). Text im letzten solchen
 * Steuerelement davor genügt.
 */

/** Der Platzhalter der Engine; sie setzt ihn selbst, sobald der Cursor in ein leeres Steuerelement kommt. */
const PLACEHOLDER = `<w:r><w:t xml:space="preserve">${"\u00a0".repeat(4)}</w:t></w:r>`;
/**
 * Ein Zeichen ohne Breite, wo schon etwas steht, etwa eine Kommentarmarke oder ein Bild: Einen Platzhalter
 * löscht die Engine samt allem im Steuerelement, sobald jemand hineinschreibt.
 */
const NO_WIDTH = "<w:r><w:t>\u200b</w:t></w:r>";

/** Ein Steuerelement; `content` und `properties` sind die Stellen im XML, an denen das eine beginnt und das andere endet. */
type Control = { content: number; properties: number | null };

type Scan = {
  /** Wie viele Absätze um diese Stelle liegen; ein Textfeld fängt neu an und merkt sich, was außen galt. */
  paragraphs: number;
  outside: number[];
  /** Wo das zuletzt begonnene Steuerelement anfängt und wo seine Eigenschaften enden. */
  start: number;
  properties: number | null;
  /** Je offenem Steuerelement, ob LibreOffice es auch leer liest. */
  open: boolean[];
  /** Das letzte Steuerelement seit dem letzten Text. */
  last: Control | null;
  found: Control[];
};

/** Was LibreOffice wie Text liest, ausprobiert. Ein Umbruch, eine Formel und ein Bild gehören nicht dazu. */
const TEXT = /^<w:(?:t[ >]|tab\/|delText|noBreakHyphen|footnoteReference|endnoteReference|fldChar)/;
const TOKEN =
  /<w:p[ >]|<\/w:p>|<\/?w:txbxContent>|<w:sdt>|<\/w:sdtPr>|<\/?w:sdtContent>|<w:commentRangeEnd|<w:commentReference|<w:t(?: [^>]*)?>[^<]|<w:tab\/>|<w:delText|<w:noBreakHyphen|<w:footnoteReference|<w:endnoteReference|<w:fldChar/g;
/** Arten von Steuerelementen, die LibreOffice auch leer liest, ausprobiert. */
const READ_EMPTY =
  /<w:(?:date|dropDownList|comboBox|picture|docPartObj|docPartList|citation)\b|<w14:checkbox\b/;

const enter = (xml: string, scan: Scan, content: number): Scan => {
  const isReadEmpty =
    scan.open.at(-1) === true || READ_EMPTY.test(xml.slice(scan.start, scan.properties ?? scan.start));
  const isInLine = scan.paragraphs > 0;
  return {
    ...scan,
    open: [...scan.open, isReadEmpty],
    last: isReadEmpty || isInLine ? null : { content, properties: scan.properties },
  };
};

const next = (xml: string, scan: Scan, token: string, index: number): Scan => {
  if (TEXT.test(token)) return scan.last ? { ...scan, last: null } : scan;
  switch (token) {
    case "</w:p>":
      return { ...scan, paragraphs: scan.paragraphs - 1 };
    case "<w:txbxContent>":
      return { ...scan, paragraphs: 0, outside: [...scan.outside, scan.paragraphs] };
    case "</w:txbxContent>":
      return { ...scan, paragraphs: scan.outside.at(-1) ?? 0, outside: scan.outside.slice(0, -1) };
    case "<w:sdt>":
      return { ...scan, start: index, properties: null };
    case "</w:sdtPr>":
      return { ...scan, properties: index };
    case "<w:sdtContent>":
      return enter(xml, scan, index + token.length);
    case "</w:sdtContent>":
      return { ...scan, open: scan.open.slice(0, -1) };
    case "<w:commentRangeEnd":
    case "<w:commentReference":
      return scan.last ? { ...scan, last: null, found: [...scan.found, scan.last] } : scan;
    default:
      return { ...scan, paragraphs: scan.paragraphs + 1 };
  }
};

/** Die Steuerelemente, die Text brauchen, weil sonst eine Kommentarmarke zuerst kommt. */
const controlsToFill = (xml: string): Control[] =>
  [...xml.matchAll(TOKEN)].reduce<Scan>((scan, { 0: token, index }) => next(xml, scan, token, index), {
    paragraphs: 0,
    outside: [],
    start: 0,
    properties: null,
    open: [],
    last: null,
    found: [],
  }).found;

const OPENING = "<w:sdtContent>";
const CLOSING = "</w:sdtContent>";
/** Wo der Inhalt endet, der bei `from` beginnt. */
const endOfContent = (xml: string, from: number): number => {
  const end = xml.indexOf(CLOSING, from);
  const nested = xml.indexOf(OPENING, from);
  if (nested === -1 || nested > end) return end;
  return endOfContent(xml, endOfContent(xml, nested + OPENING.length) + CLOSING.length);
};

/** Die Stelle im ersten Absatz, vor der noch kein Inhalt steht. */
const FIRST_CONTENT = /<w:p[ >](?:(?!<w:r[ >]|<w:comment|<w:sdt>|<m:oMath|<\/w:p>)[\s\S])*/;
const EMPTY_PARAGRAPHS =
  /^(?:<w:p(?: [^>]*)?>(?:<w:pPr>(?:(?!<\/w:pPr>)[\s\S])*<\/w:pPr>)?(?:<w:r(?: [^>]*)?><\/w:r>)*<\/w:p>)+$/;

const fill = (xml: string, { content, properties }: Control): string => {
  const inner = xml.slice(content, endOfContent(xml, content));
  const first = FIRST_CONTENT.exec(inner);
  // Vor einem Fußnotenzeichen verträgt LibreOffice im Steuerelement keinen Text.
  if (!first || /<w:(?:footnote|endnote)Reference/.test(inner)) return xml;
  const at = content + first.index + first[0].length;
  if (properties === null || !EMPTY_PARAGRAPHS.test(inner))
    return xml.slice(0, at) + NO_WIDTH + xml.slice(at);
  const isMarked = xml.slice(xml.lastIndexOf("<w:sdt>", properties), properties).includes("<w:showingPlcHdr");
  return [
    xml.slice(0, properties),
    isMarked ? "" : "<w:showingPlcHdr/>",
    xml.slice(properties, at),
    PLACEHOLDER,
    xml.slice(at),
  ].join("");
};

/** Der Teil einer .docx, in dem vor jeder Kommentarmarke nach einem leeren Steuerelement Text steht. */
export const fillControlsBeforeComments = (xml: string): string => controlsToFill(xml).reduceRight(fill, xml);
