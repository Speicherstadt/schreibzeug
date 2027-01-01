import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFRawStream,
  PDFXRefStreamParser,
} from "pdf-lib";
import { refuse } from "./refusal";

/**
 * Öffnet ein PDF mit pdf-lib. Zu einem Querverweis-Stream legt pdf-lib (1.17.1, PDFXRefStreamParser.parseEntries) für
 * jeden Eintrag, den /Index oder /Size nennen (ISO 32000-1, Tabelle 17), ein Objekt an, auch wenn die Daten längst zu
 * Ende sind. Hier zählt deshalb vorher, wie viele Einträge fehlen.
 */

/** So viele dürfen in der ganzen Datei fehlen: Manche Programme schreiben ein etwas zu großes /Size. */
const MAX_MISSING_ENTRIES = 10_000;

const numbersIn = (array: PDFArray | undefined): number[] =>
  (array?.asArray() ?? []).map((_, index) => array?.lookup(index, PDFNumber).asNumber() ?? 0);

/** Wie viele Einträge der Stream nennt, die nicht in seinen Daten stehen. */
const missingEntries = (stream: PDFRawStream): number => {
  const { dict } = stream;
  const index = dict.lookupMaybe(PDFName.of("Index"), PDFArray);
  const named = index
    ? numbersIn(index)
        .filter((_, at) => at % 2 === 1)
        .reduce((sum, count) => sum + Math.max(0, count), 0)
    : dict.lookup(PDFName.of("Size"), PDFNumber).asNumber();
  // Erst dann lohnt es, die Daten zu entpacken.
  if (named <= MAX_MISSING_ENTRIES) return 0;
  const width = numbersIn(dict.lookup(PDFName.of("W"), PDFArray)).reduce((sum, bytes) => sum + bytes, 0);
  const present = width > 0 ? decodePDFRawStream(stream).decode().length / width : 0;
  return Math.max(0, named - present);
};

const missing = new WeakMap<PDFContext, number>();
const hasTooFew = (context: PDFContext) => (missing.get(context) ?? 0) > MAX_MISSING_ENTRIES;

/*
 * pdf-lib bietet keine Option dafür. Die Prüfung sitzt deshalb an der einen Stelle, über die es jeden solchen Stream
 * liest, und gilt für jedes PDF im selben Prozess, auch für das, aus dem read_pdf eine E-Rechnung liest. Einen Stream,
 * bei dem sie wirft, nimmt pdf-lib als unlesbares Objekt.
 */
const { forStream } = PDFXRefStreamParser;
PDFXRefStreamParser.forStream = (stream) => {
  const { context } = stream.dict;
  missing.set(context, (missing.get(context) ?? 0) + missingEntries(stream));
  if (hasTooFew(context)) throw new Error("The cross-reference stream names entries it does not hold.");
  return forStream(stream);
};

/**
 * Das PDF, auch ein verschlüsseltes, mit unveränderten Metadaten. Nennen seine Querverweise viel mehr Objekte, als in
 * ihnen stehen, wird es abgelehnt.
 */
export const loadPdf = async (pdf: Uint8Array): Promise<PDFDocument> => {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false, ignoreEncryption: true });
  if (hasTooFew(doc.context))
    refuse(
      "Das PDF nennt viel mehr Objekte, als es enthält (/Size); Schreibzeug signiert es nicht.",
      "too_many_objects",
    );
  return doc;
};
