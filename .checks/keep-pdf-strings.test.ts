// Der Eingriff in x2t.wasm und drawingfile.wasm (engine/scripts/keep-pdf-strings.ts, #623, #776) an kleinen Modulen mit
// denselben Stellen; an den echten prüft es e2e/pdf-strings.spec.ts.
import { describe, expect, it } from "vitest";
import { keepPdfStrings } from "../engine/scripts/keep-pdf-strings";

/** Die Länge immer in zwei Bytes (LEB128), damit auch mehr als 127 hineinpassen. */
const section = (id: number, ...content: number[]) => [
  ...[id, (content.length & 0x7f) | 0x80, content.length >> 7],
  ...content,
];
const body = (...code: number[]) => [code.length + 1, 0, ...code];

/**
 * 1, wenn die Bytes der Zeichenkette kopiert werden, sonst 0; `makeBinary` ist die Nummer des Parameters, der das
 * verlangt: 3 wie in DictToCDictObject, 7 wie in DictToCDictObject2.
 */
const copying = (makeBinary: number) =>
  body(
    ...[0x02, 0x40, 0x20, makeBinary, 0x45, 0x04, 0x40, 0x20, 0x00, 0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x45],
    ...[0x0d, 0x01, 0x0b, 0x20, 0x00, 0x28, 0x02, 0x04, 0x1a, 0x41, 0x01, 0x0f, 0x0b, 0x41, 0x00, 0x0b],
  );
const COPIES = copying(3);
const COPIES_2 = copying(7);
/** Wie Close: die Adresse der Zeichen, mit denen ein Name geschrieben wird. */
const NAME = body(
  ...[0x20, 0x02, 0x28, 0x02, 0x10, 0x20, 0x05, 0x20, 0x02, 0x2c, 0x00, 0x1b, 0x41, 0x00, 0x48, 0x1b],
  ...[0x20, 0x01, 0x2d, 0x00, 0x00, 0x41, 0x7f, 0x73, 0x1a, 0x0b],
);
const exported = (name: string, kind: number, index: number) => [1, name.charCodeAt(0), kind, index];

/** Typ mit so vielen i32 als Parametern und einem als Ergebnis. */
const takes = (count: number) => [0x60, count, ...Array<number>(count).fill(0x7f), 1, 0x7f];

const moduleWith = (first: number[], second: number[]) =>
  Uint8Array.of(
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, 4, 0x60, 0, 0, ...takes(4), ...takes(8), ...takes(6)),
    ...section(2, 1, 1, 0x65, 1, 0x66, 0, 0),
    ...section(3, 3, 1, 2, 3),
    ...section(5, 1, 0, 1),
    ...section(
      ...[7, 4, ...exported("m", 2, 0), ...exported("c", 0, 1), ...exported("d", 0, 2)],
      ...exported("n", 0, 3),
    ),
    ...section(10, 3, ...first, ...second, ...NAME),
    // Ein eigener Abschnitt, wie ihn Compiler anhängen, bleibt unberührt.
    ...section(0, 1, 0x78, 0x80, 0x01),
  );

type Exports = {
  m: WebAssembly.Memory;
  c: (string: number, object: number, key: number, makeBinary: number) => number;
  d: (string: number, ...others: number[]) => number;
  n: (...locals: number[]) => number;
};

const run = (wasm: Uint8Array<ArrayBuffer>) =>
  new WebAssembly.Instance(new WebAssembly.Module(wasm), { e: { f: () => {} } }).exports as Exports;

const patched = run(keepPdfStrings(moduleWith(COPIES, COPIES_2), "x2t.wasm"));

/** Wie DictToCDictObject2 in drawingfile.wasm: die Zeichenkette in 9 statt 0, `makeBinary` weiter in 7. */
const COPY_IN_PAGES = [
  ...[0x02, 0x40, 0x02, 0x40, 0x20, 0x07, 0x0d, 0x00, 0x20, 0x09, 0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x45],
  ...[0x0d, 0x01, 0x0b, 0x20, 0x09, 0x28, 0x02, 0x04, 0x1a, 0x41, 0x01, 0x0f, 0x0b],
];
/** Eine Funktion, die 9 mit ihrem ersten Parameter belegt, diesen Code ausführt und sonst 0 zurückgibt. */
const inPages = (...code: number[]) => {
  const all = [0x01, 0x02, 0x7f, 0x20, 0x00, 0x21, 0x09, ...code, 0x41, 0x00, 0x0b];
  return [all.length, ...all];
};

/** Legt eine GString an und fragt beim Kopieren von Seiten, ob ihre Bytes kopiert werden. */
const copiesInPages = ({ d, m }: Exports, text: string, { isHex = false, makeBinary = false } = {}) => {
  const view = new DataView(m.buffer);
  view.setUint8(64, isHex ? 1 : 0);
  view.setInt32(68, text.length, true);
  view.setInt32(72, 128, true);
  new Uint8Array(m.buffer, 128).set([...Array.from(text, (char) => char.charCodeAt(0)), 0]);
  return d(64, 0, 0, 0, 0, 0, 0, makeBinary ? 1 : 0) === 1;
};

/** Legt eine GString an und ihren Schlüssel (std::string) und fragt, ob ihre Bytes kopiert werden. */
const copies = ({ c, d, m }: Exports, text: string, { isHex = false, makeBinary = false, key = "" } = {}) => {
  const view = new DataView(m.buffer);
  const write = (at: number, chars: string) =>
    new Uint8Array(m.buffer, at).set([...Array.from(chars, (char) => char.charCodeAt(0)), 0]);
  view.setUint8(64, isHex ? 1 : 0);
  view.setInt32(68, text.length, true);
  view.setInt32(72, 128, true);
  write(128, text);
  write(32, key);
  view.setUint8(43, key.length);
  const wanted = makeBinary ? 1 : 0;
  const [first, second] = [c(64, 0, 32, wanted), d(64, 0, 0, 0, 0, 0, 0, wanted)];
  if (key === "") expect(first).toBe(second);
  return first === 1;
};

describe("keepPdfStrings", () => {
  it.each([
    ["PDFDocEncoding", "C\xe4rl"],
    ["Akzente unter 0x20", "\x18"],
    ["Bytes mit einer Null", "a\0b"],
    ["ein Byte einer Kennung", "\xfe"],
    ["0x7F", "\x7f"],
  ])("kopiert die Bytes: %s", (_name, text) => {
    expect(copies(run(moduleWith(COPIES, COPIES_2)), text)).toBe(false);
    expect(copies(patched, text)).toBe(true);
  });

  it.each([
    ["leer", ""],
    ["ASCII", "/Helv 12 Tf ~\n\t"],
    ["UTF-16BE", "\xfe\xff\0C\0\xe4"],
    ["UTF-16LE", "\xff\xfeC\0\xe4\0"],
    ["UTF-8 mit Kennung", "\xef\xbb\xbfC\xc3\xa4"],
  ])("lässt den Text wie bisher: %s", (_name, text) => {
    expect(copies(patched, text)).toBe(false);
  });

  it("kopiert weiter, was hexadezimal dasteht oder Bytes sein soll", () => {
    expect(copies(patched, "Carl", { isHex: true })).toBe(true);
    expect(copies(patched, "Carl", { makeBinary: true })).toBe(true);
  });

  it("lässt das schreibende Programm lesbar, das x2t beim Speichern als Ersteller übernimmt", () => {
    expect(copies(patched, "Microsoft\xae Word", { key: "Producer" })).toBe(false);
    expect(copies(patched, "Microsoft\xae Word", { key: "Producer", isHex: true })).toBe(true);
    for (const key of ["Creator", "Title", "Produce", "Producer2"])
      expect(copies(patched, "Microsoft\xae Word", { key })).toBe(true);
  });

  it("schreibt den Namen eines Ziels so, wie ihn der Verweis darauf hat", () => {
    const { n, m } = patched;
    const view = new DataView(m.buffer);
    const [text, frame, string, chars, long] = [200, 300, 400, 500, 600];
    view.setInt32(frame + 56, string, true);
    view.setInt32(string + 8, chars, true);
    const name = () => n(0, text, frame, 0, 0, frame + 16);
    view.setUint8(text, 1);
    expect(name()).toBe(chars);
    // UTF-16: der umgewandelte Text, ein std::string, kurz an Ort und Stelle oder lang anderswo.
    view.setUint8(text, 0);
    expect(name()).toBe(frame + 16);
    view.setInt32(frame + 16, long, true);
    view.setInt8(frame + 27, -1);
    expect(name()).toBe(long);
  });

  it.each([
    ["eine Stelle fehlt", moduleWith(COPIES, body(0x41, 0x00, 0x0b))],
    ["eine Stelle steht zweimal da", moduleWith(COPIES, COPIES)],
  ])("bricht ab, wenn x2t anders übersetzt ist: %s", (_name, wasm) => {
    expect(() => keepPdfStrings(wasm, "x2t.wasm")).toThrow(/^x2t\.wasm .*keep-pdf-strings\.ts/);
  });

  it("kopiert die Bytes auch, wenn drawingfile.wasm Seiten herausnimmt", () => {
    const original = moduleWith(COPIES, inPages(...COPY_IN_PAGES));
    const pages = run(keepPdfStrings(original, "drawingfile.wasm"));
    expect(copiesInPages(run(original), "J\xf6rg")).toBe(false);
    expect(copiesInPages(pages, "J\xf6rg")).toBe(true);
    for (const text of ["", "Carl", "\xfe\xff\0C\0\xe4", "\xef\xbb\xbfC\xc3\xa4"])
      expect(copiesInPages(pages, text)).toBe(false);
    expect(copiesInPages(pages, "Carl", { isHex: true })).toBe(true);
    expect(copiesInPages(pages, "Carl", { makeBinary: true })).toBe(true);
  });

  it.each([
    ["die Stelle fehlt", moduleWith(COPIES, COPIES_2)],
    ["die Stelle steht zweimal da", moduleWith(COPIES, inPages(...COPY_IN_PAGES, ...COPY_IN_PAGES))],
  ])("bricht ab, wenn drawingfile.wasm anders übersetzt ist: %s", (_name, wasm) => {
    expect(() => keepPdfStrings(wasm, "drawingfile.wasm")).toThrow(
      /^drawingfile\.wasm .*keep-pdf-strings\.ts/,
    );
  });
});
