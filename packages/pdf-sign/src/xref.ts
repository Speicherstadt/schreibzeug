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

/** Leerraum (7.2.2, mit NUL) und Kommentare (7.2.3) ab `at` überspringen, wie ein Lexer. */
const skipSpace = (text: string, at: number): number => {
  let i = at;
  for (;;) {
    while (i < text.length && " \t\n\r\f\0".includes(text.charAt(i))) i++;
    if (text.charAt(i) !== "%") return i;
    while (i < text.length && text.charAt(i) !== "\n" && text.charAt(i) !== "\r") i++;
  }
};

/** Das nächste Token ab `at`: eine Folge regulärer Zeichen (7.2.2), vorher Leerraum und Kommentare. */
const tokenAt = (text: string, at: number) => {
  const start = skipSpace(text, at);
  const token = /^[^\s\0()<>[\]{}/%]*/.exec(text.slice(start, start + 64))?.[0] ?? "";
  return { start, token, end: start + token.length };
};

const isNumber = (token: string) => /^\d+$/.test(token);

/**
 * Eine Querverweistabelle ab dem Schlüsselwort xref, und wo ihr Trailer beginnt (7.5.4, 7.5.5). Kopf
 * jedes Unterabschnitts und das Schlüsselwort trailer liest ein Lexer, also über Kommentare hinweg;
 * die Einträge selbst haben ein festes Format, alles andere darin wird abgelehnt.
 */
const tableEntries = (pdf: Uint8Array, offset: number) => {
  const text = latin1(pdf.subarray(offset));
  const entries: [number, Entry][] = [];
  const row = /(\d{10})\s(\d{5})\s([nf])\s{0,2}/y;
  let at = 4;
  for (;;) {
    const first = tokenAt(text, at);
    if (first.token === "trailer") return { entries, trailerAt: offset + skipSpace(text, first.end) };
    const count = tokenAt(text, first.end);
    if (!isNumber(first.token) || !isNumber(count.token)) refuse(MISMATCH);
    at = skipSpace(text, count.end);
    for (let index = 0; index < Number(count.token); index++) {
      row.lastIndex = at;
      const entry = row.exec(text);
      if (!entry) refuse(MISMATCH);
      at = row.lastIndex;
      const [offsetOrNext, generation, type] = [Number(entry[1]), Number(entry[2]), entry[3]];
      entries.push([
        Number(first.token) + index,
        type === "n" ? { kind: "at", offset: offsetOrNext, generation } : { kind: "free" },
      ]);
    }
  }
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
  const objectStreams = new Map<number, { data: Uint8Array; first: number; pairs: number[] }>();
  const objectStream = (number: number) => {
    const cached = objectStreams.get(number);
    if (cached) return cached;
    const entry = entries.get(number);
    const found = entry?.kind === "at" ? objectAt(pdf, entry.offset, context) : null;
    const object = found?.object;
    if (!(object instanceof PDFRawStream) || found?.number !== number) refuse(MISMATCH);
    const data = decodePDFRawStream(object).decode();
    const first = numberIn(object.dict, "First") ?? 0;
    // Am Anfang N Paare aus Objektnummer und Offset ab /First (7.5.7).
    const pairs = latin1(data.subarray(0, first)).trim().split(/\s+/).map(Number);
    const parsed = { data, first, pairs };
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
    const at = stream.first + (stream.pairs[2 * entry.index + 1] ?? 0);
    return {
      generation: 0,
      object: PDFObjectParser.forBytes(stream.data.subarray(at), context).parseObject(),
    };
  };
};

/**
 * Linearisiert ist eine Datei, deren erstes Objekt in den ersten 1024 Bytes ein Wörterbuch mit
 * /Linearized und /L gleich der Dateilänge ist (F.3.3, Tabelle F.1: „A mismatch indicates that the
 * file is not linearized“). Ein Leser liest dann die Tabelle direkt dahinter und springt über /T in
 * die Haupttabelle. Beides muss dorthin führen, wohin auch startxref und /Prev führen: startxref auf
 * die Tabelle der ersten Seite (F.3.11), /T auf den ersten Eintrag der Haupttabelle bei /Prev,
 * bei einem Querverweis-Stream auf ihn selbst (Tabelle F.1).
 */
const checkLinearization = (pdf: Uint8Array, context: PDFContext, start: number, trailer: PDFDict) => {
  const head = latin1(pdf.subarray(0, 2048));
  // Das erste Objekt so, wie ein Lexer es findet: „n g obj“ hinter Header und Kommentaren.
  const [number, generation] = [tokenAt(head, 0), tokenAt(head, tokenAt(head, 0).end)];
  const obj = tokenAt(head, generation.end);
  const isObject = isNumber(number.token) && isNumber(generation.token) && obj.token === "obj";
  const parsed =
    isObject && number.start < 1024
      ? PDFObjectParser.forBytes(pdf.subarray(obj.end), context).parseObject()
      : null;
  const dict = parsed instanceof PDFDict && parsed.has(PDFName.of("Linearized")) ? parsed : null;
  // Steht /Linearized am Anfang, aber nicht im ersten Objekt, könnte ein anderer Lexer es anders lesen.
  if (!dict) {
    if (head.slice(0, 1024).includes("/Linearized")) refuse(MISMATCH);
    return;
  }
  if (numberIn(dict, "L") !== pdf.length) return;
  // Hinter dem ersten „endobj“ der Datei (so sucht Poppler) und dem des Wörterbuchs, wenn beide gleich sind.
  const endobj = head.indexOf("endobj", obj.end);
  if (endobj < 0 || endobj !== head.indexOf("endobj")) refuse(MISMATCH);
  const firstPage = endobj + "endobj".length + (/^\s*/.exec(head.slice(endobj + 6))?.[0].length ?? 0);
  if (firstPage !== start) refuse(MISMATCH);
  const [main, t] = [numberIn(trailer, "Prev"), numberIn(dict, "T")];
  if (main === undefined || t === undefined || t >= pdf.length) refuse(MISMATCH);
  const table = latin1(pdf.subarray(main, main + 4)) === "xref";
  // Tabelle F.1 nennt den Leerraum vor dem ersten Eintrag; manche Schreiber zeigen auf den Eintrag
  // selbst. Beides führt zum ersten Eintrag dieser Tabelle, alles andere nicht.
  const atFirstEntry =
    /^xref\s+0\s+\d+\s*$/.test(latin1(pdf.subarray(main, t))) &&
    /^\s*0{10} 65535 f/.test(latin1(pdf.subarray(t, t + 32)));
  if (table ? !atFirstEntry : t !== main) refuse(MISMATCH);
};

/**
 * Wo ein Leser die Querverweise sonst betreten könnte, muss er an derselben Stelle ankommen wie über
 * das letzte startxref: Der Header steht bei Byte 0 (7.5.2; Acrobat rechnet Offsets sonst ab dem
 * Header), hinter dem letzten %%EOF steht nur Leerraum (7.5.5; Leser suchen startxref am Ende), und
 * ein linearisiertes PDF verweist auf dieselben Tabellen.
 */
export const checkEntryPoints = (
  pdf: Uint8Array,
  context: PDFContext,
  start: number,
  trailer: PDFDict,
): void => {
  if (latin1(pdf.subarray(0, 5)) !== "%PDF-") refuse(MISMATCH);
  if (!/startxref\s+\d+\s+%%EOF\s*$/.test(latin1(pdf.subarray(Math.max(0, pdf.length - 1024)))))
    refuse(MISMATCH);
  try {
    checkLinearization(pdf, context, start, trailer);
  } catch (error) {
    if (isRefusal(error)) throw error;
    refuse(MISMATCH);
  }
};

const bytesOf = (object: PDFObject): Uint8Array => {
  const buffer = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(buffer, 0);
  return buffer;
};

/** Ob beide Objekte gleich geschrieben werden, Streams mit ihrem Inhalt. */
const same = (a: PDFObject, b: PDFObject): boolean => {
  const [x, y] = [bytesOf(a), bytesOf(b)];
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
};

/** Objekt- und Querverweis-Streams: pdf-lib löst sie beim Lesen auf und behält sie nicht. */
const isStructure = (object: PDFObject) => {
  const type = object instanceof PDFRawStream ? object.dict.get(PDFName.of("Type")) : undefined;
  return type === PDFName.of("ObjStm") || type === PDFName.of("XRef");
};

/**
 * Macht pdf-libs Sicht zu der eines Lesers, oder lehnt ab. Die Regel ist geschlossen: Jedes Objekt,
 * auf das ein Eintrag der Querverweise zeigt, ist in pdf-libs Fassung bytegleich vorhanden, Streams
 * eingeschlossen; ein Objekt- oder Querverweis-Stream hat bei pdf-lib keine Fassung. Was pdf-lib
 * darüber hinaus gelesen hat (hinter %%EOF, frei, ohne Eintrag), entfernt sie, denn kein Leser
 * erreicht es. Abgelehnt wird auch ein Eintrag ab /Size (Tabelle 15: Leser „shall“ ihn
 * ignorieren, Poppler liest ihn doch), ein anderer Katalog als im Trailer und ein /Encrypt dort.
 */
export const checkAgainstCrossReferences = (
  pdf: Uint8Array,
  context: PDFContext,
  start: number,
  trailer: PDFDict,
): void => {
  if (context.trailerInfo.Root !== trailer.get(PDFName.of("Root"))) refuse(MISMATCH);
  if (trailer.has(PDFName.of("Encrypt")))
    refuse("Das PDF ist verschlüsselt; Schreibzeug kann es nicht signieren.");
  try {
    const { entries, size } = readEntries(pdf, start, context);
    const resolve = resolver(pdf, entries, context);
    const reached = new Set<PDFRef>();
    for (const [number, entry] of entries) {
      const found = resolve(number, entry);
      if (!found) continue;
      if (number >= size) refuse(MISMATCH);
      const ref = PDFRef.of(number, found.generation);
      const ours = context.lookup(ref);
      if (isStructure(found.object) ? ours !== undefined : !ours || !same(ours, found.object))
        refuse(MISMATCH);
      reached.add(ref);
    }
    for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref)) context.delete(ref);
  } catch (error) {
    if (isRefusal(error)) throw error;
    refuse(MISMATCH);
  }
};
