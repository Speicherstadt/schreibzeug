import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFXRefStreamParser,
} from "pdf-lib";
import { refuse } from "./refusal";

/**
 * Öffnet ein PDF mit pdf-lib. Zu einem Querverweis-Stream legt pdf-lib (1.17.1, PDFXRefStreamParser.parseEntries) für
 * jeden Eintrag, den /Index oder /Size nennen (ISO 32000-1, Tabelle 17), ein Objekt an, auch wenn die Daten längst zu
 * Ende sind, und wirft dann alle weg (PDFParser.parseIndirectObject): Gebraucht wird nur der Trailer.
 */

/** Die Querverweis-Streams jedes geladenen PDFs. */
const crossReferences = new WeakMap<PDFContext, PDFRawStream[]>();

/** Derselbe Stream ohne Einträge. */
const withoutEntries = ({ dict }: PDFRawStream): PDFRawStream => {
  const trailer = dict.clone();
  trailer.set(PDFName.of("Index"), dict.context.obj([]));
  trailer.delete(PDFName.of("Filter"));
  trailer.delete(PDFName.of("DecodeParms"));
  return PDFRawStream.of(trailer, new Uint8Array());
};

/*
 * pdf-lib bietet keine Option dafür. Deshalb bekommt es die Streams an der einen Stelle, über die es sie liest, ohne ihre
 * Einträge. Das gilt für jedes PDF im selben Prozess, auch für das, aus dem read_pdf eine E-Rechnung liest.
 */
const { forStream } = PDFXRefStreamParser;
PDFXRefStreamParser.forStream = (stream) => {
  const { context } = stream.dict;
  const known = crossReferences.get(context) ?? [];
  known.push(stream);
  crossReferences.set(context, known);
  return forStream(withoutEntries(stream));
};

/** So viele Einträge dürfen in der ganzen Datei fehlen: Manche Programme schreiben ein etwas zu großes /Size. */
const MAX_MISSING_ENTRIES = 10_000;
/** So viele dürfen alle Fassungen zusammen nennen: weit mehr, als gewöhnliche PDFs haben, und noch schnell gelesen. */
const MAX_ENTRIES = 2_000_000;

const numbersIn = (array: PDFArray): number[] =>
  Array.from({ length: array.size() }, (_, index) => array.lookup(index, PDFNumber).asNumber());
const sum = (numbers: number[]): number => numbers.reduce((total, number) => total + number, 0);

/** Wie viele Einträge ein Stream nennt (7.5.8.2). */
const namedEntries = ({ dict }: PDFRawStream): number => {
  const index = dict.lookupMaybe(PDFName.of("Index"), PDFArray);
  if (!index) return dict.lookup(PDFName.of("Size"), PDFNumber).asNumber();
  // Paare aus der ersten Nummer und der Zahl der Einträge.
  return sum(numbersIn(index).map((number, at) => (at % 2 === 1 ? Math.max(0, number) : 0)));
};

/** Wie viele Einträge in seinen Daten stehen. */
const heldEntries = (stream: PDFRawStream): number => {
  const widths = numbersIn(stream.dict.lookup(PDFName.of("W"), PDFArray));
  const width = sum(widths.map((bytes) => Math.max(0, Math.ceil(bytes))));
  return width > 0 ? decodePDFRawStream(stream).decode().length / width : 0;
};

/** Ob die Querverweise viel mehr Einträge nennen, als sie haben oder ein PDF braucht. */
const namesTooMany = (streams: PDFRawStream[]): boolean => {
  const named = streams.map(namedEntries);
  // Erst dann lohnt es, die Daten zu entpacken.
  if (sum(named) <= MAX_MISSING_ENTRIES) return false;
  if (sum(named) > MAX_ENTRIES) return true;
  const missing = streams.map((stream, at) => Math.max(0, (named[at] ?? 0) - heldEntries(stream)));
  return sum(missing) > MAX_MISSING_ENTRIES;
};

/**
 * Das PDF, auch ein verschlüsseltes, mit unveränderten Metadaten. Nennen seine Querverweise viel mehr Objekte, als in
 * ihnen stehen, wird es abgelehnt.
 */
export const loadPdf = async (pdf: Uint8Array): Promise<PDFDocument> => {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false, ignoreEncryption: true });
  if (namesTooMany(crossReferences.get(doc.context) ?? []))
    refuse(
      "Das PDF nennt viel mehr Objekte, als es enthält (/Size); Schreibzeug signiert es nicht.",
      "too_many_objects",
    );
  return doc;
};
