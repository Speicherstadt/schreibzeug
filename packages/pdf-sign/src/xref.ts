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

/** Die letzten Bytes der Datei: Trailer, „startxref“, sein Offset und „%%EOF“ (7.5.5). */
export const TAIL_BYTES = 4096;

/** Der Offset hinter dem letzten „startxref“ am Ende der Datei, NaN ohne einen. */
export const lastStartxref = (pdf: Uint8Array): number => {
  const tail = latin1(pdf.subarray(Math.max(0, pdf.length - TAIL_BYTES)));
  return Number([...tail.matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1] ?? Number.NaN);
};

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
    if (!isNumber(first.token) || !isNumber(count.token)) refuse(MISMATCH, "xref_mismatch");
    at = skipSpace(text, count.end);
    for (let index = 0; index < Number(count.token); index++) {
      row.lastIndex = at;
      const entry = row.exec(text);
      if (!entry) refuse(MISMATCH, "xref_mismatch");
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
    w instanceof PDFNumber ? Math.max(0, w.asNumber()) : 0,
  );
  const size = numberIn(dict, "Size") ?? 0;
  const index = (
    dict.lookupMaybe(PDFName.of("Index"), PDFArray)?.asArray() ?? [PDFNumber.of(0), PDFNumber.of(size)]
  ).map((n) => (n instanceof PDFNumber ? n.asNumber() : 0));
  const data = decodePDFRawStream(stream).decode();
  const [w0 = 1, w1 = 0, w2 = 0] = widths;
  // Was nicht ganz in den Daten steht, ist 0. So zählt /W nie mehr Bytes, als da sind.
  const field = (at: number, width: number) => {
    if (at + width > data.length) return 0;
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
    if (!(found?.object instanceof PDFRawStream)) refuse(MISMATCH, "xref_mismatch");
    add(streamEntries(found.object));
    return found.object.dict;
  };
  let size: number | undefined;
  const visited = new Set<number>();
  for (let offset: number | undefined = start; offset !== undefined; ) {
    if (visited.has(offset) || visited.size >= MAX_SECTIONS || offset >= pdf.length)
      refuse(MISMATCH, "xref_mismatch");
    visited.add(offset);
    let trailer: PDFDict;
    if (latin1(pdf.subarray(offset, offset + 4)) === "xref") {
      const table = tableEntries(pdf, offset);
      add(table.entries);
      const parsed = PDFObjectParser.forBytes(pdf.subarray(table.trailerAt), context).parseObject();
      if (!(parsed instanceof PDFDict)) refuse(MISMATCH, "xref_mismatch");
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
    if (!(object instanceof PDFRawStream) || found?.number !== number) refuse(MISMATCH, "xref_mismatch");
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
      if (!found || found.number !== number || found.generation !== entry.generation)
        refuse(MISMATCH, "xref_mismatch");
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
 * Leerraum nach ISO 32000-1 7.2.2, Tabelle 1 (NUL, HT, LF, FF, CR, SP), derselbe für Popplers Lexer
 * (Lexer.cc, specialChars = 1).
 */
const SPACE_BYTES = [0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20];
const SPACE = SPACE_BYTES.map((byte) => `\\x${byte.toString(16).padStart(2, "0")}`).join("");
const isPopplerSpace = (byte: number | undefined) => byte !== undefined && SPACE_BYTES.includes(byte);

/**
 * Wo Poppler die Querverweise eines linearisierten PDFs liest: hinter dem ersten „endobj“ in den
 * ersten 1024 Bytes, ohne Lexer gesucht, und dem Leerraum danach (poppler-24.02.0 PDFDoc.cc:2023–
 * 2052, linearizationSearchSize 1024). Null ohne „endobj“ dort.
 */
const popplerLinearizedStart = (pdf: Uint8Array): number | null => {
  const head = pdf.subarray(0, 1024);
  const endobj = latin1(head).indexOf("endobj");
  if (endobj < 0) return null;
  let at = endobj + "endobj".length;
  while (at < head.length && isPopplerSpace(head[at])) at++;
  return at;
};

/** Trennzeichen (7.2.2, Tabelle 2; Lexer.cc, specialChars = 2). */
const DELIMITERS = "()<>\\[\\]{}/%";

/**
 * Ob die Datei die Dateilänge als ganze Zahl trägt, wie Poppler /L liest (poppler-24.02.0): Eine
 * Zahl beginnt nach Leerraum oder einem Trennzeichen (Lexer::getObj liest eine Folge regulärer
 * Zeichen als Name oder Kommando), mit „+“ und führenden Nullen; sie endet an der ersten
 * Nicht-Ziffer, ein Punkt macht sie zum Real (Zahlenzweig von Lexer::getObj). Dict::lookupInt nimmt
 * nur Int (Dict.cc:222–232, Object.h:318), also kein Real und keinen Überlauf nach Int64.
 */
const containsLength = (pdf: Uint8Array) =>
  new RegExp(`(?<![^${SPACE}${DELIMITERS}])\\+?0*${pdf.length}(?![0-9.])`).test(latin1(pdf));

const LINEARIZED =
  "Ein PDF-Programm könnte dieses PDF als für die Web-Anzeige optimiert lesen und nach dem Signieren anders anzeigen als jetzt; Schreibzeug signiert es deshalb nicht.";

/**
 * Wo ein Leser die Querverweise sonst betreten könnte, muss er an derselben Stelle ankommen wie über
 * das letzte startxref. Der Header steht bei Byte 0 (7.5.2; Acrobat rechnet Offsets sonst ab dem
 * Header), hinter dem letzten %%EOF steht nur Leerraum (7.5.5; Leser suchen startxref am Ende). Und:
 * Liest Poppler die Datei als linearisiert, nimmt es die Querverweise hinter dem ersten „endobj“
 * in den ersten 1024 Bytes; gibt es dort keines, beginnt es bei 0, scheitert und rekonstruiert, mit
 * der letzten Fassung jedes Objekts (PDFDoc.cc:2023–2052, XRef.cc:285–310). Linearisiert liest es
 * nur, wenn /L als ganze Zahl gleich der Dateilänge ist (Linearization.cc:53 mit Dict::lookupInt,
 * PDFDoc.cc:706); containsLength erkennt jede solche Zahl. Abgelehnt wird deshalb, wenn die Datei
 * ihre Länge so trägt und startxref nicht hinter das erste „endobj“ zeigt oder es keines gibt,
 * ohne zu prüfen, was dort steht: Wie ein Lexer das liest, entscheidet hier nichts. Ein frisch
 * linearisiertes PDF hat dort seinen startxref (F.3.11), ein linearisiertes mit angehängtem Update
 * ein /L, das nicht mehr stimmt.
 */
export const checkEntryPoints = (pdf: Uint8Array): void => {
  if (latin1(pdf.subarray(0, 5)) !== "%PDF-") refuse(MISMATCH, "xref_mismatch");
  const end = new RegExp(`startxref[${SPACE}]+\\d+[${SPACE}]+%%EOF[${SPACE}]*$`);
  if (!end.test(latin1(pdf.subarray(Math.max(0, pdf.length - 1024))))) refuse(MISMATCH, "xref_mismatch");
  checkLinearizedReading(pdf);
};

/**
 * Die Regel für linearisiertes Lesen allein. Sie gilt auch für das Ergebnis jedes inkrementellen
 * Updates (update.ts `appendUpdate`): Dessen Länge lässt sich vorausberechnen (fester Platz für die
 * Signatur, die Striche einer Unterschrift), ein /L kann also erst danach stimmen (achte Runde von
 * sicherheit-pruefen in #166). Die Zahlen der /ByteRange lösen
 * sie nicht aus, sie sind alle kleiner als die Länge.
 */
export const checkLinearizedReading = (pdf: Uint8Array): void => {
  if (popplerLinearizedStart(pdf) !== lastStartxref(pdf) && containsLength(pdf)) {
    refuse(LINEARIZED, "linearized");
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
  if (context.trailerInfo.Root !== trailer.get(PDFName.of("Root"))) refuse(MISMATCH, "xref_mismatch");
  if (trailer.has(PDFName.of("Encrypt")))
    refuse("Das PDF ist verschlüsselt; Schreibzeug kann es nicht signieren.", "encrypted");
  try {
    const { entries, size } = readEntries(pdf, start, context);
    const resolve = resolver(pdf, entries, context);
    const reached = new Set<PDFRef>();
    for (const [number, entry] of entries) {
      const found = resolve(number, entry);
      if (!found) continue;
      if (number >= size) refuse(MISMATCH, "xref_mismatch");
      const ref = PDFRef.of(number, found.generation);
      const ours = context.lookup(ref);
      if (isStructure(found.object) ? ours !== undefined : !ours || !same(ours, found.object))
        refuse(MISMATCH, "xref_mismatch");
      reached.add(ref);
    }
    for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref)) context.delete(ref);
    // Ohne Katalog hat das PDF für einen Leser keine Seiten.
    if (!context.lookup(context.trailerInfo.Root)) refuse(MISMATCH, "xref_mismatch");
  } catch (error) {
    if (isRefusal(error)) throw error;
    refuse(MISMATCH, "xref_mismatch");
  }
};
