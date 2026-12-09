import {
  type PDFContext,
  PDFCrossRefSection,
  PDFCrossRefStream,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRef,
  PDFTrailer,
  PDFTrailerDict,
} from "pdf-lib";
import { latin1 } from "./bytes";

/**
 * An incremental update (ISO 32000-1 7.5.6): the changed and new objects are appended after the
 * file, with a cross-reference section for just them and a trailer whose /Prev points to the
 * previous section. The bytes before stay as they are, and with them every earlier signature.
 */

/** Where the file's last cross-reference section is, what kind it is and how many objects it counts. */
type PreviousSection = { offset: number; stream: boolean; size: number };

/** The PDF, opened to be changed, and its last cross-reference section. */
export type OpenedForUpdate = { doc: PDFDocument; previous: PreviousSection };

/** The last bytes of the file: the trailer, "startxref", its offset and "%%EOF" (7.5.5). */
const TAIL_BYTES = 4096;

const sizeIn = (dictionary: string) => Number(/\/Size\s+(\d+)/.exec(dictionary)?.[1] ?? 0);

const previousSection = (pdf: Uint8Array): PreviousSection | null => {
  const tail = latin1(pdf.subarray(Math.max(0, pdf.length - TAIL_BYTES)));
  const offset = Number([...tail.matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1] ?? Number.NaN);
  if (!(offset > 0 && offset < pdf.length)) return null;
  // At the offset: the keyword xref of a table (7.5.4) or "n g obj" of a cross-reference stream,
  // whose dictionary holds the trailer's entries (7.5.8.2); a table's trailer comes before startxref.
  const section = latin1(pdf.subarray(offset, offset + TAIL_BYTES));
  const stream = !section.startsWith("xref");
  const size = sizeIn(stream ? section : tail.slice(tail.lastIndexOf("trailer")));
  return { offset, stream, size };
};

/**
 * Opens the PDF for an update. New objects get numbers from the previous /Size on: a number below
 * it may be a free entry with a later generation (7.5.4), and reusing it would be wrong.
 */
export const openForUpdate = async (pdf: Uint8Array): Promise<OpenedForUpdate | null> => {
  const previous = previousSection(pdf);
  if (!previous) return null;
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  doc.context.largestObjectNumber = Math.max(doc.context.largestObjectNumber, previous.size - 1);
  return { doc, previous };
};

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

const bytesOf = (object: {
  sizeInBytes(): number;
  copyBytesInto(buffer: Uint8Array, offset: number): number;
}) => {
  const buffer = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(buffer, 0);
  return buffer;
};

const indirectObject = (ref: PDFRef, object: PDFObject) => {
  const body = bytesOf(object);
  const head = ascii(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
  const tail = ascii("\nendobj\n");
  const out = new Uint8Array(head.length + body.length + tail.length);
  out.set(head, 0);
  out.set(body, head.length);
  out.set(tail, head.length + body.length);
  return out;
};

/**
 * The trailer entries the update carries over: "all the entries except the Prev entry … from the
 * previous trailer" (7.5.6), as pdf-lib read them (Root, Encrypt, Info, ID), with the new /Size
 * and /Prev. A hybrid file's /XRefStm stays in the trailer of its own section (7.5.8.4).
 */
const trailerEntries = (context: PDFContext, size: number, previous: PreviousSection) => {
  const { Root, Encrypt, Info, ID } = context.trailerInfo;
  return context.obj({
    Size: PDFNumber.of(size),
    Prev: PDFNumber.of(previous.offset),
    Root,
    ...(Encrypt ? { Encrypt } : {}),
    ...(Info ? { Info } : {}),
    ...(ID ? { ID } : {}),
  });
};

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

type Written = { ref: PDFRef; offset: number };

/**
 * The cross-reference section for the written objects and the trailer, starting at `offset`. It
 * takes the kind of the previous section: a file with cross-reference streams only must not use
 * the keywords xref and trailer (7.5.8.1).
 */
const crossReference = (
  context: PDFContext,
  previous: PreviousSection,
  written: Written[],
  offset: number,
): Uint8Array[] => {
  const startxref = [bytesOf(PDFTrailer.forLastCrossRefSectionOffset(offset)), ascii("\n")];
  if (previous.stream) {
    const ref = PDFRef.of(context.largestObjectNumber + 1);
    const dict = trailerEntries(context, ref.objectNumber + 1, previous);
    dict.set(PDFName.of("Type"), PDFName.of("XRef"));
    // Uncompressed: a reader needs no filter to find the objects. The stream lists itself (7.5.8.3).
    const stream = PDFCrossRefStream.of(dict, [], false);
    for (const entry of [...written, { ref, offset }]) stream.addUncompressedEntry(entry.ref, entry.offset);
    return [indirectObject(ref, stream), ...startxref];
  }
  const section = PDFCrossRefSection.createEmpty();
  for (const entry of written) section.addEntry(entry.ref, entry.offset);
  const trailer = PDFTrailerDict.of(trailerEntries(context, context.largestObjectNumber + 1, previous));
  return [bytesOf(section), bytesOf(trailer), ascii("\n"), ...startxref];
};

/** The PDF with the objects behind `refs`, changed or new, appended as an incremental update. */
export const appendUpdate = (
  pdf: Uint8Array,
  { doc, previous }: OpenedForUpdate,
  refs: PDFRef[],
): Uint8Array => {
  const { context } = doc;
  // The update starts on a line of its own, after the previous "%%EOF" (7.5.5).
  const last = pdf.at(-1);
  const parts = last === 0x0a || last === 0x0d ? [] : [ascii("\n")];
  let offset = pdf.length + (parts[0]?.length ?? 0);
  // In ascending order: one subsection per run of consecutive numbers (7.5.4).
  const written = [...new Set(refs)]
    .sort((a, b) => a.objectNumber - b.objectNumber)
    .map((ref): Written => {
      const object = context.lookup(ref);
      if (!object) throw new Error(`Objekt ${ref.toString()} fehlt.`);
      const bytes = indirectObject(ref, object);
      parts.push(bytes);
      offset += bytes.length;
      return { ref, offset: offset - bytes.length };
    });
  return concat([pdf, ...parts, ...crossReference(context, previous, written, offset)]);
};
