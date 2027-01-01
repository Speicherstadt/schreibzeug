/*
 * LibreOffice (24.2 geprüft) öffnet eine .docx nicht, in der nach einem Inhaltssteuerelement um ganze
 * Absätze ohne Text eine Kommentarmarke kommt, bevor wieder Text kommt (#477). Text im letzten solchen
 * Steuerelement davor genügt.
 */

/**
 * Der Platzhalter der Engine; sie setzt ihn selbst, sobald der Cursor ein leeres Steuerelement wieder verlässt
 * (sdkjs, word/Editor/Document.js, CheckContentControlPlaceholderOnBlur).
 */
const PLACEHOLDER = `<w:r><w:t xml:space="preserve">${"\u00a0".repeat(4)}</w:t></w:r>`;
/**
 * Ein Zeichen ohne Breite, wo schon etwas steht, etwa eine Kommentarmarke oder ein Bild: Einen Platzhalter
 * löscht die Engine samt allem im Steuerelement, sobald jemand hineinschreibt.
 */
const noWidth = (format: string) => `<w:r>${format}<w:t>\u200b</w:t></w:r>`;

/** Ein Stapel, der beim Ablegen nichts kopiert: Die Dateien können von Fremden kommen und groß sein. */
type Stack<T> = { top: T; rest: Stack<T>; depth: number } | null;
const push = <T>(rest: Stack<T>, top: T): Stack<T> => ({ top, rest, depth: (rest?.depth ?? 0) + 1 });
/** Tiefer verschachtelt der Konverter Steuerelemente nicht (127 Ebenen gemessen). */
const MAX_DEPTH = 200;

type Properties = {
  /** Wo sie im XML enden. */
  end: number;
  /** Ob LibreOffice das Steuerelement auch leer liest. */
  isReadEmpty: boolean;
  /** Ob das Steuerelement schon als leer gilt. */
  isMarked: boolean;
};
/** Ein Steuerelement; `content` ist die Stelle im XML, an der sein Inhalt beginnt. */
type Control = { content: number; properties: Properties | null };

type Scan = {
  /** Wie viele Absätze um diese Stelle liegen; ein Textfeld fängt neu an und merkt sich, was außen galt. */
  paragraphs: number;
  outside: Stack<number>;
  /** Wo das zuletzt begonnene Steuerelement anfängt, und seine Eigenschaften. */
  start: number;
  properties: Properties | null;
  /** Je offenem Steuerelement, ob LibreOffice es auch leer liest. */
  open: Stack<boolean>;
  /** Das letzte Steuerelement seit dem letzten Text. */
  last: Control | null;
  /** Wächst an Ort und Stelle, sonst kopierte jeder Fund die Liste. */
  found: Control[];
};

/** Was LibreOffice wie Text liest, ausprobiert. Ein Umbruch, eine Formel und ein Bild gehören nicht dazu. */
const TEXT = /^<w:(?:t[ >]|tab\/|delText|noBreakHyphen|footnoteReference|endnoteReference|fldChar)/;
const TOKEN =
  /<w:p[ >]|<\/w:p>|<\/?w:txbxContent>|<w:sdt>|<\/w:sdtPr>|<\/?w:sdtContent>|<w:commentRangeEnd|<w:commentReference|<w:t(?: [^<>]*)?>[^<]|<w:tab\/>|<w:delText|<w:noBreakHyphen|<w:footnoteReference|<w:endnoteReference|<w:fldChar/g;
/** Arten von Steuerelementen, die LibreOffice auch leer liest, ausprobiert. */
const READ_EMPTY =
  /<w:(?:date|dropDownList|comboBox|picture|docPartObj|docPartList|citation)\b|<w14:checkbox\b/;

const propertiesOf = (xml: string, start: number, end: number): Properties => {
  const inside = xml.slice(start, end);
  return { end, isReadEmpty: READ_EMPTY.test(inside), isMarked: inside.includes("<w:showingPlcHdr") };
};

const enter = (scan: Scan, content: number): Scan => {
  const isReadEmpty = scan.open?.top === true || scan.properties?.isReadEmpty === true;
  const isInLine = scan.paragraphs > 0;
  const open = push(scan.open, isReadEmpty);
  const isTooDeep = (open?.depth ?? 0) > MAX_DEPTH;
  return {
    ...scan,
    open,
    last: isReadEmpty || isInLine || isTooDeep ? null : { content, properties: scan.properties },
  };
};

const next = (xml: string, scan: Scan, token: string, index: number): Scan => {
  if (TEXT.test(token)) return scan.last ? { ...scan, last: null } : scan;
  switch (token) {
    case "</w:p>":
      return { ...scan, paragraphs: scan.paragraphs - 1 };
    case "<w:txbxContent>":
      return { ...scan, paragraphs: 0, outside: push(scan.outside, scan.paragraphs) };
    case "</w:txbxContent>":
      return { ...scan, paragraphs: scan.outside?.top ?? 0, outside: scan.outside?.rest ?? null };
    case "<w:sdt>":
      return { ...scan, start: index, properties: null };
    case "</w:sdtPr>":
      return scan.properties ? scan : { ...scan, properties: propertiesOf(xml, scan.start, index) };
    case "<w:sdtContent>":
      return enter(scan, index + token.length);
    case "</w:sdtContent>":
      return { ...scan, open: scan.open?.rest ?? null };
    case "<w:commentRangeEnd":
    case "<w:commentReference":
      if (!scan.last) return scan;
      scan.found.push(scan.last);
      return { ...scan, last: null };
    default:
      return { ...scan, paragraphs: scan.paragraphs + 1 };
  }
};

/** Die Steuerelemente, die Text brauchen, weil sonst eine Kommentarmarke zuerst kommt. */
const controlsToFill = (xml: string): Control[] =>
  [...xml.matchAll(TOKEN)].reduce<Scan>((scan, { 0: token, index }) => next(xml, scan, token, index), {
    paragraphs: 0,
    outside: null,
    start: 0,
    properties: null,
    open: null,
    last: null,
    found: [],
  }).found;

/** Wo der Inhalt endet, der an einer Stelle beginnt, für alle Steuerelemente in einem Durchgang. */
const endsOfContent = (xml: string): Map<number, number> => {
  const open: number[] = [];
  const ends = new Map<number, number>();
  for (const { 0: tag, index } of xml.matchAll(/<\/?w:sdtContent>/g)) {
    if (tag === "<w:sdtContent>") open.push(index + tag.length);
    else ends.set(open.pop() ?? -1, index);
  }
  return ends;
};

/** Was im ersten Absatz schon Inhalt ist, oder sein Ende. */
const CONTENT = /<w:r[ >]|<w:comment|<w:sdt>|<m:oMath|<\/w:p>/;
/**
 * Nur ein einziger leerer Absatz ohne Abschnittswechsel und Schriftformat bekommt den Platzhalter: Die Engine
 * ersetzt ihn beim Hineinschreiben samt allen Absätzen und ihrem Format.
 */
const EMPTY_PARAGRAPH =
  /^<w:p(?: [^>]*)?>(?:<w:pPr>(?:(?!<\/w:pPr>|<w:sectPr\b)[\s\S])*<\/w:pPr>)?(?:<w:r(?: [^>]*)?>(?:<w:rPr><\/w:rPr>)?<\/w:r>)*<\/w:p>$/;
/** Darüber liefe in V8 der Stapel des Ausdrucks über, gemessen ab rund 10 Millionen Zeichen. */
const MAX_EMPTY_LENGTH = 1_000_000;
const isEmptyParagraph = (inner: string) => inner.length <= MAX_EMPTY_LENGTH && EMPTY_PARAGRAPH.test(inner);

/** Das Schriftformat eines leeren Laufs am Anfang; in ihm schriebe weiter, wer das Steuerelement ausfüllt. */
const FORMAT =
  /^<w:r(?: [^>]*)?>(<w:rPr>(?!<\/w:rPr>)(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>(?:<\/w:rPrChange><\/w:rPr>)?)<\/w:r>/;
const MAX_FORMAT_LENGTH = 10_000;
const formatAt = (xml: string, at: number) => FORMAT.exec(xml.slice(at, at + MAX_FORMAT_LENGTH))?.[1] ?? "";

type Insertion = { at: number; text: string };

/** Was in ein Steuerelement kommt, und an welche Stellen. */
const insertionsFor = (xml: string, { content, properties }: Control, end: number): Insertion[] => {
  const inner = xml.slice(content, end);
  const paragraph = inner.search(/<w:p[ >]/);
  // Vor einem Fußnotenzeichen verträgt LibreOffice im Steuerelement keinen Text.
  if (paragraph === -1 || /<w:(?:footnote|endnote)Reference/.test(inner)) return [];
  const before = inner.slice(paragraph).search(CONTENT);
  const at = before === -1 ? end : content + paragraph + before;
  if (!properties || !isEmptyParagraph(inner)) return [{ at, text: noWidth(formatAt(xml, at)) }];
  return [
    ...(properties.isMarked ? [] : [{ at: properties.end, text: "<w:showingPlcHdr/>" }]),
    { at, text: PLACEHOLDER },
  ];
};

/** Der Teil einer .docx, in dem vor jeder Kommentarmarke nach einem leeren Steuerelement Text steht. */
export const fillControlsBeforeComments = (xml: string): string => {
  const controls = controlsToFill(xml);
  if (controls.length === 0) return xml;
  const ends = endsOfContent(xml);
  const insertions = controls
    .flatMap((control) => insertionsFor(xml, control, ends.get(control.content) ?? control.content))
    .sort((a, b) => a.at - b.at);
  // Alles auf einmal zusammensetzen: Je Steuerelement das ganze Dokument zu kopieren, dauerte quadratisch.
  return [
    ...insertions.flatMap(({ at, text }, i) => [xml.slice(insertions[i - 1]?.at ?? 0, at), text]),
    xml.slice(insertions.at(-1)?.at ?? 0),
  ].join("");
};
