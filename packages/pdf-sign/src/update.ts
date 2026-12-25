import forge from "node-forge";
import {
  PDFArray,
  type PDFContext,
  PDFCrossRefSection,
  PDFCrossRefStream,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFObjectParser,
  PDFRef,
  PDFStream,
  PDFTrailer,
  PDFTrailerDict,
} from "pdf-lib";
import { latin1 } from "./bytes";
import { refuse } from "./refusal";
import {
  checkAgainstCrossReferences,
  checkEntryPoints,
  checkLinearizedReading,
  lastStartxref,
  TAIL_BYTES,
  tableTrailerAt,
} from "./xref";

/**
 * Ein inkrementelles Update (ISO 32000-1 7.5.6): Die geänderten und neuen Objekte kommen hinter die
 * Datei, mit einem Querverweisabschnitt nur für sie und einem Trailer, dessen /Prev auf den vorigen
 * Abschnitt zeigt. Die Bytes davor bleiben, und mit ihnen jede frühere Signatur.
 */

/** Der letzte Querverweisabschnitt der Datei: wo, welche Art und sein Trailer-Wörterbuch. */
type PreviousSection = { offset: number; stream: boolean; trailer: PDFDict };

/** Das PDF, zum Ändern geöffnet, und sein letzter Querverweisabschnitt. */
export type OpenedForUpdate = { doc: PDFDocument; previous: PreviousSection };

const UNREADABLE_END = "Das Ende des PDFs (startxref) lässt sich nicht lesen.";

/** Das Wörterbuch, das bei `at` mit „<<“ beginnt, bei einem Stream das des Streams. */
const dictionaryAt = (pdf: Uint8Array, at: number, context: PDFContext): PDFDict => {
  const parsed = at < 0 ? null : PDFObjectParser.forBytes(pdf.subarray(at), context).parseObject();
  const dict = parsed instanceof PDFStream ? parsed.dict : parsed;
  if (!(dict instanceof PDFDict)) refuse(UNREADABLE_END, "unreadable_end");
  return dict;
};

const previousSection = (pdf: Uint8Array, context: PDFContext): PreviousSection => {
  const offset = lastStartxref(pdf);
  if (!(offset > 0 && offset < pdf.length)) refuse(UNREADABLE_END, "unreadable_end");
  const section = latin1(pdf.subarray(offset, offset + TAIL_BYTES));
  // Eine Tabelle beginnt mit dem Schlüsselwort xref, ihr Trailer folgt ihr (7.5.4, 7.5.5). Er steht
  // nicht immer am Ende: In einem linearisierten PDF zeigt startxref auf die Tabelle der ersten Seite
  // am Anfang, der Trailer am Ende hat nur /Size (F.3.4, F.3.11); und ein „trailer“ hinter %%EOF
  // gehört zu keinem Abschnitt.
  if (/^xref\s/.test(section)) {
    return { offset, stream: false, trailer: dictionaryAt(pdf, tableTrailerAt(pdf, offset), context) };
  }
  // Ein Querverweis-Stream ist ein Objekt mit /Type /XRef; sein Wörterbuch hält den Trailer (7.5.8.2).
  const head = section.slice(0, Math.max(0, section.indexOf("stream")));
  if (!/^\d+\s+\d+\s+obj\b/.test(section) || !/\/Type\s*\/XRef\b/.test(head))
    refuse(UNREADABLE_END, "unreadable_end");
  return { offset, stream: true, trailer: dictionaryAt(pdf, offset + section.indexOf("<<"), context) };
};

/**
 * Höchstens 8 388 607 indirekte Objekte, also /Size höchstens 8 388 608 (ISO 32000-1 Anhang C,
 * Tabelle C.1). Geprüft wird die /Size des Updates; ein zu großes /Size der Eingabe fällt damit auch.
 */
const MAX_SIZE = 8_388_608;

const checkSize = (size: number) => {
  if (size > MAX_SIZE)
    refuse(
      "Das PDF nennt mehr Objekte, als ein PDF haben kann (/Size); Schreibzeug signiert es nicht.",
      "too_many_objects",
    );
};

/**
 * Öffnet das PDF für ein Update. Neue Objekte bekommen Nummern ab der vorigen /Size: Eine Nummer
 * darunter kann ein freier Eintrag mit späterer Generation sein, sie wiederzuverwenden wäre falsch
 * (7.5.4).
 */
export const openForUpdate = async (pdf: Uint8Array): Promise<OpenedForUpdate> => {
  // Geladen wird auch ein verschlüsseltes PDF, damit es eine eigene Meldung bekommt: pdf-lib kann es
  // weder entschlüsseln noch verschlüsselt schreiben.
  const doc = await PDFDocument.load(pdf, { updateMetadata: false, ignoreEncryption: true });
  if (doc.isEncrypted) refuse("Das PDF ist verschlüsselt; Schreibzeug kann es nicht signieren.", "encrypted");
  const previous = previousSection(pdf, doc.context);
  checkEntryPoints(pdf);
  checkAgainstCrossReferences(pdf, doc.context, previous.offset, previous.trailer);
  const size = previous.trailer.lookupMaybe(PDFName.of("Size"), PDFNumber)?.asNumber() ?? 0;
  // Nach dem Abgleich hat pdf-lib nur noch Objekte unter /Size (xref.ts); eine größere Nummer, die
  // es vorher gelesen hatte, bestimmt die neuen nicht.
  doc.context.largestObjectNumber = size - 1;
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

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const indirectObject = (ref: PDFRef, object: PDFObject) =>
  concat([ascii(`${ref.objectNumber} ${ref.generationNumber} obj\n`), bytesOf(object), ascii("\nendobj\n")]);

/**
 * Was nicht in den neuen Trailer kommt: /Prev und /Size schreibt das Update neu, /XRefStm gehört zum
 * Abschnitt seines hybriden Trailers (7.5.8.4), der Rest nur zu einem Querverweis-Stream (Tabellen 5
 * und 17).
 */
const NOT_CARRIED = new Set(
  [
    ...["Prev", "Size", "XRefStm"],
    ...["Type", "W", "Index", "Length", "Filter", "DecodeParms", "F", "FFilter", "FDecodeParms", "DL"],
  ].map((key) => PDFName.of(key)),
);

/**
 * Der zweite Teil von /ID „shall be a changing identifier based on the file's contents at the time
 * it was last updated“, der erste bleibt (14.4): MD5 über Zeit, Größe und den vorigen Teil, denn 14.4
 * nennt Zeit und Größe; über den ganzen Inhalt dauerte es bei großen Dateien Sekunden.
 */
const updatedId = (pdf: Uint8Array, id: PDFArray) => {
  const digest = forge.md.md5
    .create()
    .update(`${new Date().toISOString()} ${pdf.length} ${id.get(-1 + id.size())}`);
  return [id.get(0), PDFHexString.of(digest.digest().toHex())];
};

/**
 * Der Trailer des Updates: „all the entries except the Prev entry … from the previous trailer“
 * (7.5.6), mit neuer /Size, /Prev und /ID.
 */
const trailerEntries = (pdf: Uint8Array, { doc, previous }: OpenedForUpdate, size: number) => {
  const { context } = doc;
  const dict = context.obj({});
  for (const [key, value] of previous.trailer.entries()) {
    if (!NOT_CARRIED.has(key)) dict.set(key, value);
  }
  dict.set(PDFName.of("Size"), PDFNumber.of(size));
  dict.set(PDFName.of("Prev"), PDFNumber.of(previous.offset));
  const id = previous.trailer.lookupMaybe(PDFName.of("ID"), PDFArray);
  if (id && id.size() > 0) dict.set(PDFName.of("ID"), context.obj(updatedId(pdf, id)));
  return dict;
};

type Written = { ref: PDFRef; offset: number };

/**
 * Querverweisabschnitt und Trailer zu den geschriebenen Objekten, ab `offset`. Der Abschnitt hat die
 * Art des vorigen: Eine Datei nur mit Querverweis-Streams kennt die Schlüsselwörter xref und trailer
 * nicht mehr (7.5.8.1).
 */
const crossReference = (pdf: Uint8Array, opened: OpenedForUpdate, written: Written[], offset: number) => {
  const { context } = opened.doc;
  const startxref = [bytesOf(PDFTrailer.forLastCrossRefSectionOffset(offset)), ascii("\n")];
  // Ein Querverweis-Stream ist selbst ein Objekt und bekommt die nächste Nummer.
  const size = context.largestObjectNumber + 1 + (opened.previous.stream ? 1 : 0);
  checkSize(size);
  if (opened.previous.stream) {
    const ref = PDFRef.of(size - 1);
    const dict = trailerEntries(pdf, opened, size);
    dict.set(PDFName.of("Type"), PDFName.of("XRef"));
    // Unkomprimiert: Ein Leser braucht keinen Filter, um die Objekte zu finden. Der Stream führt sich
    // selbst (7.5.8.3).
    const stream = PDFCrossRefStream.of(dict, [], false);
    for (const entry of [...written, { ref, offset }]) stream.addUncompressedEntry(entry.ref, entry.offset);
    return [indirectObject(ref, stream), ...startxref];
  }
  const section = PDFCrossRefSection.createEmpty();
  for (const entry of written) section.addEntry(entry.ref, entry.offset);
  const trailer = PDFTrailerDict.of(trailerEntries(pdf, opened, size));
  return [bytesOf(section), bytesOf(trailer), ascii("\n"), ...startxref];
};

/**
 * Das PDF mit den Objekten hinter `refs`, geändert oder neu, als inkrementelles Update angehängt.
 * `complete` füllt in den fertigen Bytes noch aus, was erst dann feststeht (beim Signieren /ByteRange
 * und /Contents), ohne die Länge zu ändern; `offsetOf` sagt, wo ein geschriebenes Objekt beginnt.
 * Erst das Ergebnis wird geprüft, hier für jedes Update:
 * Seine Länge lässt sich vorausberechnen, ein /L kann also erst danach stimmen und Poppler eine
 * andere Fassung lesen lassen (achte Runde von sicherheit-pruefen in #166).
 */
export const appendUpdate = async (
  pdf: Uint8Array,
  opened: OpenedForUpdate,
  refs: PDFRef[],
  complete: (updated: Uint8Array, offsetOf: (ref: PDFRef) => number) => Uint8Array | Promise<Uint8Array> = (
    updated,
  ) => updated,
): Promise<Uint8Array> => {
  const { context } = opened.doc;
  // Das Update beginnt auf einer eigenen Zeile, nach dem vorigen „%%EOF“ (7.5.5).
  const last = pdf.at(-1);
  const parts: Uint8Array[] = last === 0x0a || last === 0x0d ? [] : [ascii("\n")];
  let offset = pdf.length + (parts[0]?.length ?? 0);
  // Aufsteigend: je Folge fortlaufender Nummern ein Unterabschnitt (7.5.4).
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
  const offsetOf = (ref: PDFRef): number => {
    const found = written.find((entry) => entry.ref === ref);
    if (!found) throw new Error(`Objekt ${ref.toString()} gehört nicht zum Update.`);
    return found.offset;
  };
  const updated = concat([pdf, ...parts, ...crossReference(pdf, opened, written, offset)]);
  const finished = await complete(updated, offsetOf);
  checkLinearizedReading(finished);
  return finished;
};
