import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFObjectParser,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from "pdf-lib";
import { latin1 } from "./bytes";
import { isRefusal, refuse } from "./refusal";

/**
 * Die Querverweise einer Datei, so wie ein Leser sie liest: vom letzten Abschnitt über /XRefStm und
 * /Prev zurück, der neueste Eintrag je Objektnummer gilt (ISO 32000-1 7.5.4, 7.5.6, 7.5.8). pdf-lib
 * liest die Datei dagegen von vorn nach hinten und nimmt die letzte Fassung eines Objekts, auch eine
 * hinter %%EOF oder eine, die kein Querverweis nennt. Damit ein Update nichts anderes schreibt und
 * signiert, als ein Leser zeigt, müssen beide Sichten übereinstimmen.
 */

type Entry =
  | { kind: "free" }
  | { kind: "at"; offset: number; generation: number }
  | { kind: "inStream"; stream: number; index: number };

const MISMATCH =
  "Das PDF enthält Objekte, die nicht seinen Querverweisen entsprechen; signiert würde etwas anderes, als ein Leser zeigt. Schreibzeug signiert es deshalb nicht.";

/** Höchstens so viele Abschnitte: eine /Prev-Kette im Kreis oder ohne Ende kostet nicht beliebig. */
const MAX_SECTIONS = 1024;

const numberIn = (dict: PDFDict, key: string) => dict.lookupMaybe(PDFName.of(key), PDFNumber)?.asNumber();

/** Das indirekte Objekt bei `offset`: „n g obj“, dann das Objekt (7.3.10). */
const objectAt = (pdf: Uint8Array, offset: number, context: PDFContext) => {
  const head = /^(\d+)\s+(\d+)\s+obj\b/.exec(latin1(pdf.subarray(offset, offset + 40)));
  if (!head) return null;
  const object = PDFObjectParser.forBytes(pdf.subarray(offset + head[0].length), context).parseObject();
  return { number: Number(head[1]), generation: Number(head[2]), object };
};

/** Eine Querverweistabelle ab dem Schlüsselwort xref, und wo ihr Trailer beginnt (7.5.4). */
const tableEntries = (pdf: Uint8Array, offset: number) => {
  const text = latin1(pdf.subarray(offset));
  const entries: [number, Entry][] = [];
  const header = /\s*(\d+)\s+(\d+)\s*/y;
  const row = /(\d{10})\s(\d{5})\s([nf])\s{0,2}/y;
  let at = 4;
  for (;;) {
    header.lastIndex = at;
    const sub = header.exec(text);
    if (!sub) break;
    at = header.lastIndex;
    for (let index = 0; index < Number(sub[2]); index++) {
      row.lastIndex = at;
      const entry = row.exec(text);
      if (!entry) refuse(MISMATCH);
      at = row.lastIndex;
      const [offsetOrNext, generation, type] = [Number(entry[1]), Number(entry[2]), entry[3]];
      entries.push([
        Number(sub[1]) + index,
        type === "n" ? { kind: "at", offset: offsetOrNext, generation } : { kind: "free" },
      ]);
    }
  }
  const trailer = text.indexOf("trailer", at);
  const start = trailer < 0 ? -1 : text.indexOf("<<", trailer);
  if (start < 0) refuse(MISMATCH);
  return { entries, trailerAt: offset + start };
};

/** Wo das Wörterbuch des Trailers der Tabelle bei `offset` beginnt. */
export const tableTrailerAt = (pdf: Uint8Array, offset: number): number =>
  tableEntries(pdf, offset).trailerAt;

/** Die Einträge eines Querverweis-Streams, mit /W und /Index (7.5.8.2, 7.5.8.3). */
const streamEntries = (stream: PDFRawStream): [number, Entry][] => {
  const { dict } = stream;
  const widths = (dict.lookupMaybe(PDFName.of("W"), PDFArray)?.asArray() ?? []).map((w) =>
    w instanceof PDFNumber ? w.asNumber() : 0,
  );
  const size = numberIn(dict, "Size") ?? 0;
  const index = (
    dict.lookupMaybe(PDFName.of("Index"), PDFArray)?.asArray() ?? [PDFNumber.of(0), PDFNumber.of(size)]
  ).map((n) => (n instanceof PDFNumber ? n.asNumber() : 0));
  const data = decodePDFRawStream(stream).decode();
  const [w0 = 1, w1 = 0, w2 = 0] = widths;
  const field = (at: number, width: number) => {
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 256 + (data[at + i] ?? 0);
    return value;
  };
  const entries: [number, Entry][] = [];
  let at = 0;
  for (let pair = 0; pair + 1 < index.length; pair += 2) {
    for (let n = 0; n < (index[pair + 1] ?? 0); n++) {
      // Ohne Typfeld gilt Typ 1 (Tabelle 17, /W); die Typen stehen in Tabelle 18.
      const type = w0 === 0 ? 1 : field(at, w0);
      const second = field(at + w0, w1);
      const third = field(at + w0 + w1, w2);
      at += w0 + w1 + w2;
      const entry: Entry =
        type === 1
          ? { kind: "at", offset: second, generation: third }
          : type === 2
            ? { kind: "inStream", stream: second, index: third }
            : { kind: "free" };
      entries.push([(index[pair] ?? 0) + n, entry]);
    }
  }
  return entries;
};

/** Alle Einträge der Kette ab `start`, je Objektnummer der neueste, und die /Size des letzten Trailers. */
const readEntries = (pdf: Uint8Array, start: number, context: PDFContext) => {
  const entries = new Map<number, Entry>();
  const add = (list: [number, Entry][]) => {
    for (const [number, entry] of list) if (!entries.has(number)) entries.set(number, entry);
  };
  const xrefStream = (offset: number) => {
    const found = objectAt(pdf, offset, context);
    if (!(found?.object instanceof PDFRawStream)) refuse(MISMATCH);
    add(streamEntries(found.object));
    return found.object.dict;
  };
  let size: number | undefined;
  const visited = new Set<number>();
  for (let offset: number | undefined = start; offset !== undefined; ) {
    if (visited.has(offset) || visited.size >= MAX_SECTIONS || offset >= pdf.length) refuse(MISMATCH);
    visited.add(offset);
    let trailer: PDFDict;
    if (latin1(pdf.subarray(offset, offset + 4)) === "xref") {
      const table = tableEntries(pdf, offset);
      add(table.entries);
      const parsed = PDFObjectParser.forBytes(pdf.subarray(table.trailerAt), context).parseObject();
      if (!(parsed instanceof PDFDict)) refuse(MISMATCH);
      trailer = parsed;
      // Ein hybrider Trailer: erst die Tabelle, dann der Stream, dann /Prev (7.5.8.4).
      const hybrid = numberIn(trailer, "XRefStm");
      if (hybrid !== undefined) xrefStream(hybrid);
    } else {
      trailer = xrefStream(offset);
    }
    size ??= numberIn(trailer, "Size");
    offset = numberIn(trailer, "Prev");
  }
  return { entries, size: size ?? 0 };
};

/** Das Objekt, auf das ein Eintrag zeigt; aus einem Objekt-Stream mit /N und /First (7.5.7). */
const resolver = (pdf: Uint8Array, entries: Map<number, Entry>, context: PDFContext) => {
  const objectStreams = new Map<number, { data: Uint8Array; first: number; offsets: number[] }>();
  const objectStream = (number: number) => {
    const cached = objectStreams.get(number);
    if (cached) return cached;
    const entry = entries.get(number);
    const found = entry?.kind === "at" ? objectAt(pdf, entry.offset, context) : null;
    if (!(found?.object instanceof PDFRawStream) || found.number !== number) refuse(MISMATCH);
    const data = decodePDFRawStream(found.object).decode();
    const first = numberIn(found.object.dict, "First") ?? 0;
    const count = numberIn(found.object.dict, "N") ?? 0;
    const numbers = latin1(data.subarray(0, first)).trim().split(/\s+/).map(Number);
    const offsets = Array.from({ length: count }, (_, i) => numbers[2 * i + 1] ?? 0);
    const parsed = { data, first, offsets };
    objectStreams.set(number, parsed);
    return parsed;
  };
  return (number: number, entry: Entry): { generation: number; object: PDFObject } | null => {
    if (entry.kind === "free") return null;
    if (entry.kind === "at") {
      const found = objectAt(pdf, entry.offset, context);
      if (!found || found.number !== number || found.generation !== entry.generation) refuse(MISMATCH);
      return found;
    }
    const stream = objectStream(entry.stream);
    const at = stream.first + (stream.offsets[entry.index] ?? 0);
    return {
      generation: 0,
      object: PDFObjectParser.forBytes(stream.data.subarray(at), context).parseObject(),
    };
  };
};

const serialized = (object: PDFObject) => {
  const buffer = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(buffer, 0);
  return latin1(buffer);
};

/**
 * Lehnt ab, wenn pdf-libs Sicht von der eines Lesers abweicht: ein anderer Katalog im Trailer oder
 * ein Objekt (außer Streams, die das Update nie neu schreibt), das anders aussieht als das, auf das
 * die Querverweise zeigen.
 */
export const checkAgainstCrossReferences = (
  pdf: Uint8Array,
  context: PDFContext,
  start: number,
  trailer: PDFDict,
): void => {
  if (context.trailerInfo.Root !== trailer.get(PDFName.of("Root"))) refuse(MISMATCH);
  try {
    const { entries, size } = readEntries(pdf, start, context);
    const resolve = resolver(pdf, entries, context);
    for (const [number, entry] of entries) {
      if (number >= size) continue;
      const found = resolve(number, entry);
      if (!found || found.object instanceof PDFStream) continue;
      const ours = context.lookup(PDFRef.of(number, found.generation));
      if (!ours || serialized(ours) !== serialized(found.object)) refuse(MISMATCH);
    }
  } catch (error) {
    if (isRefusal(error)) throw error;
    refuse(MISMATCH);
  }
};
