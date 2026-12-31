import { readFileSync } from "node:fs";
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from "pdf-lib";
import { addToAnnots, indirect } from "./placeholder";
import { asResult, refuse, type Signed } from "./refusal";
import { readTrueType, type TrueType } from "./truetype";
import { appendUpdate, openForUpdate } from "./update";

/**
 * Seiten mit Text für den Prüfbericht eines Vorgangs (docs/internals/pdf-signatures.md, „The audit
 * report“). Nur für den Server: Die Schrift kommt von der Platte.
 *
 * Neue Seiten nach einer Signatur hält Acrobat für eine unerlaubte Änderung, eine Anmerkung nicht
 * (Adobe, Digital Signatures Workflow Guide, 3.1.1.2: „At most, form field values, additional signatures,
 * and annotations can be changed or added“). Deshalb kommen die Seiten vor der ersten Signatur dazu
 * (`addTextPages`) und der Text später als Anmerkung darauf (`stampTextPages`).
 */

/** Eine Zeile Text: `x` von links, `y` von oben bis zur Grundlinie, alles in Punkten. */
export type TextLine = { text: string; x: number; y: number; size: number };

export type ReportFont = {
  /** Wie die Zeile gezeigt wird: was die Schrift nicht zeigen kann, als „[U+738B]“. */
  shown: (text: string) => string;
  /** Wie breit eine Zeile ist, die `shown` schon durchlaufen hat. */
  width: (text: string, size: number) => number;
  file: TrueType;
};

/** Eine Seite A4 hochkant in Punkten. */
export const PAGE = { width: 595.28, height: 841.89 };

const FONT_NAME = "LiberationSans";

/**
 * Zeichen, die gezeichnet niemand sähe oder falsch läse, auch wenn die Schrift eine Glyphe hat: Steuer-
 * und Formatzeichen (etwa die Umkehr der Schreibrichtung), Zeilentrenner, einzelne Surrogate, und
 * Hebräisch, das hier von links nach rechts liefe.
 */
const UNSHOWABLE = /[\p{C}\p{Zl}\p{Zp}\p{Script=Hebrew}]/u;

const codePointOf = (char: string) => char.codePointAt(0) ?? 0;

/** Die Schrift aus `fonts/` (Liberation Sans, OFL 1.1, fonts/OFL.txt). */
export const loadReportFont = (): ReportFont => {
  const file = readTrueType(
    new Uint8Array(readFileSync(new URL("../fonts/LiberationSans-Regular.ttf", import.meta.url))),
  );
  const shownChar = (char: string) =>
    UNSHOWABLE.test(char) || file.glyphOf(codePointOf(char)) === 0
      ? `[U+${codePointOf(char).toString(16).toUpperCase().padStart(4, "0")}]`
      : char;
  return {
    file,
    shown: (text) => Array.from(text.normalize("NFC"), shownChar).join(""),
    width: (text, size) =>
      (Array.from(text).reduce((sum, char) => sum + file.advance(file.glyphOf(codePointOf(char))), 0) *
        size) /
      1000,
  };
};

const hex = (value: number) => value.toString(16).toUpperCase().padStart(4, "0");
/** Zwei Nachkommastellen reichen. */
const round = (value: number) => Math.round(value * 100) / 100;

/** Welches Zeichen eine Glyphe ist, damit sich der Text suchen und kopieren lässt (9.10.3). */
const toUnicode = (used: ReadonlyMap<number, string>): string => {
  const entries = [...used].map(([glyph, char]) => `<${hex(glyph)}> <${hex(codePointOf(char))}>`);
  // Höchstens 100 Einträge je Block (Adobe Technical Note #5014).
  const blocks = Array.from({ length: Math.ceil(entries.length / 100) }, (_, index) =>
    entries.slice(100 * index, 100 * (index + 1)),
  );
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange",
    ...blocks.map((block) => `${block.length} beginbfchar\n${block.join("\n")}\nendbfchar`),
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end\nend",
  ].join("\n");
};

/** Sechs Großbuchstaben vor dem Namen einer Teilschrift, je Auswahl andere (9.6.4). */
const subsetTag = (glyphs: number[]): string => {
  const sum = glyphs.reduce((hash, glyph) => (hash * 31 + glyph) % 26 ** 6, 7);
  return Array.from({ length: 6 }, (_, at) =>
    String.fromCharCode(65 + (Math.floor(sum / 26 ** at) % 26)),
  ).join("");
};

type Embedded = { ref: PDFRef; created: PDFRef[] };

/** Bettet die Schrift mit den Zeichen dieser Zeilen ein, als CIDFontType2 mit Identity-H (9.7.4, 9.7.5.2). */
const embedFont = (context: PDFContext, { file, shown }: ReportFont, pages: TextLine[][]): Embedded => {
  const used = new Map(
    Array.from(new Set(pages.flat().flatMap((line) => Array.from(shown(line.text))))).map((char) => [
      file.glyphOf(codePointOf(char)),
      char,
    ]),
  );
  const glyphs = [...used.keys()].sort((a, b) => a - b);
  const name = `${subsetTag(glyphs)}+${FONT_NAME}`;
  const program = file.subset(new Set(glyphs));
  const programRef = context.register(context.flateStream(program, { Length1: program.length }));
  const descriptorRef = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: name,
      // Symbolic (Tabelle 123, Bit 3): Die Zeichen sind Nummern von Glyphen, kein bekannter Zeichensatz.
      Flags: 4,
      FontBBox: file.box,
      ItalicAngle: 0,
      Ascent: file.ascent,
      Descent: file.descent,
      CapHeight: file.capHeight,
      StemV: 80,
      FontFile2: programRef,
    }),
  );
  const descendantRef = context.register(
    context.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: name,
      CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 },
      FontDescriptor: descriptorRef,
      W: glyphs.flatMap((glyph) => [glyph, [round(file.advance(glyph))]]),
      CIDToGIDMap: "Identity",
    }),
  );
  const unicodeRef = context.register(context.flateStream(toUnicode(used)));
  const ref = context.register(
    context.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: name,
      Encoding: "Identity-H",
      DescendantFonts: [descendantRef],
      ToUnicode: unicodeRef,
    }),
  );
  return { ref, created: [programRef, descriptorRef, descendantRef, unicodeRef, ref] };
};

/** Die Zeilen als Inhalt einer Seite oder eines Erscheinungsbilds, schwarz (9.4). */
const textOperators = ({ file, shown }: ReportFont, lines: TextLine[]): string =>
  [
    "q\n0 g\nBT",
    ...lines.map(({ text, x, y, size }) => {
      const codes = Array.from(shown(text), (char) => hex(file.glyphOf(codePointOf(char)))).join("");
      return `/F1 ${size} Tf 1 0 0 1 ${round(x)} ${round(PAGE.height - y)} Tm <${codes}> Tj`;
    }),
    "ET\nQ\n",
  ].join("\n");

const MEDIA_BOX = [0, 0, PAGE.width, PAGE.height];

/** Die neuen Seiten als Objekte unter `parent`; nichts erben sie, damit dort nichts Fremdes gilt. */
const makePages = (context: PDFContext, parent: PDFRef, pages: TextLine[][], font: ReportFont) => {
  const embedded = embedFont(context, font, pages);
  const made = pages.map((lines) => {
    const content = context.register(context.flateStream(textOperators(font, lines)));
    const page = context.register(
      context.obj({
        Type: "Page",
        Parent: parent,
        MediaBox: MEDIA_BOX,
        CropBox: MEDIA_BOX,
        Rotate: 0,
        Resources: { Font: { F1: embedded.ref } },
        Contents: content,
      }),
    );
    return { page, content };
  });
  return {
    pages: made.map(({ page }) => page),
    created: [...embedded.created, ...made.flatMap(({ page, content }) => [content, page])],
  };
};

/**
 * Hängt je Eintrag eine Seite A4 mit diesen Zeilen an, als inkrementelles Update. Nur für ein PDF ohne
 * Signatur (siehe oben); das prüft, wer aufruft.
 */
export const addTextPages = (
  pdf: Uint8Array,
  pages: TextLine[][],
  font: ReportFont,
): Promise<Signed<Uint8Array>> =>
  asResult(async () => {
    const opened = await openForUpdate(pdf);
    const { context, catalog } = opened.doc;
    const before = opened.doc.getPageCount();
    // Die Wurzel des Seitenbaums ist immer indirekt, ihre Kinder und ihre Zahl können es sein (7.7.3.2).
    const rootRef = catalog.get(PDFName.of("Pages"));
    const root = catalog.lookup(PDFName.of("Pages"), PDFDict);
    if (!(rootRef instanceof PDFRef))
      refuse("Der Seitenbaum des PDFs lässt sich nicht lesen.", "page_missing");
    const made = makePages(context, rootRef, pages, font);
    const kids = root.lookup(PDFName.of("Kids"), PDFArray);
    for (const page of made.pages) kids.push(page);
    root.set(PDFName.of("Count"), PDFNumber.of(before + pages.length));
    return appendUpdate(pdf, opened, [...made.created, rootRef, ...indirect(root, "Kids")]);
  });

/** Ein PDF nur aus solchen Seiten, mit Titel und Sprache für Screenreader (WCAG 2.2, 2.4.2 und 3.1.1). */
export const makeTextPdf = async (
  pages: TextLine[][],
  font: ReportFont,
  { title, language }: { title: string; language: string },
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.setTitle(title, { showInWindowTitleBar: true });
  doc.setLanguage(language);
  const root = doc.catalog.Pages();
  const rootRef = doc.catalog.get(PDFName.of("Pages")) as PDFRef;
  for (const page of makePages(doc.context, rootRef, pages, font).pages) root.Kids().push(page);
  root.set(PDFName.of("Count"), PDFNumber.of(pages.length));
  return doc.save({ useObjectStreams: false, addDefaultPage: false });
};

/** Print, ReadOnly, Locked, LockedContents (12.5.3, Tabelle 165, Bits 3, 7, 8 und 10). */
const LOCKED = 4 + 64 + 128 + 512;

/**
 * Eine Seite Text als Anmerkung; `contents` ist derselbe Text am Stück, damit ein Screenreader ihn vorliest
 * (12.5.2, Tabelle 164). Leser führen die Anmerkung damit auch unter den Kommentaren.
 */
export type StampPage = { lines: TextLine[]; contents?: string };

/**
 * Legt den Text als gesperrte Stempel-Anmerkungen (12.5.6.12) auf die Seiten ab `from` (negativ vom
 * Ende gezählt wie bei `Array.at`), als inkrementelles Update; die Seiten selbst bleiben, wie die früheren Signaturen sie decken.
 */
export const stampTextPages = (
  pdf: Uint8Array,
  from: number,
  stamps: StampPage[],
  { font, author, date }: { font: ReportFont; author: string; date: Date },
): Promise<Signed<Uint8Array>> =>
  asResult(async () => {
    const opened = await openForUpdate(pdf);
    const { context } = opened.doc;
    const pages = opened.doc.getPages();
    const embedded = embedFont(
      context,
      font,
      stamps.map(({ lines }) => lines),
    );
    const changed = stamps.flatMap(({ lines, contents }, index) => {
      const page = pages.at(from + index);
      if (!page) refuse("Dem PDF fehlt die Seite für den Prüfbericht.", "page_missing");
      const appearance = context.register(
        context.flateStream(textOperators(font, lines), {
          Type: "XObject",
          Subtype: "Form",
          BBox: MEDIA_BOX,
          Resources: { Font: { F1: embedded.ref } },
        }),
      );
      const stamp = context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Stamp",
          Rect: MEDIA_BOX,
          ...(contents === undefined ? {} : { Contents: PDFHexString.fromText(contents) }),
          T: PDFHexString.fromText(author),
          F: LOCKED,
          M: PDFString.fromDate(date),
          P: page.ref,
          AP: { N: appearance },
        }),
      );
      addToAnnots(page, stamp);
      return [appearance, stamp, page.ref];
    });
    return appendUpdate(pdf, opened, [...embedded.created, ...changed]);
  });
