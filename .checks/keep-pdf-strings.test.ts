// Der Eingriff in x2t.wasm (engine/scripts/keep-pdf-strings.ts, #623) an einem kleinen Modul mit denselben Stellen;
// am echten x2t prüft es e2e/pdf-strings.spec.ts.
import { describe, expect, it } from "vitest";
import { keepPdfStrings } from "../engine/scripts/keep-pdf-strings";

const section = (id: number, ...content: number[]) => [id, content.length, ...content];
const body = (...code: number[]) => [code.length + 1, 0, ...code];

/** Wie DictToCDictObject: 1, wenn die Bytes der Zeichenkette kopiert werden, sonst 0. */
const COPIES = body(
  ...[0x02, 0x40, 0x20, 0x01, 0x45, 0x04, 0x40, 0x20, 0x00, 0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x45],
  ...[0x0d, 0x01, 0x0b, 0x20, 0x00, 0x28, 0x02, 0x04, 0x1a, 0x41, 0x01, 0x0f, 0x0b, 0x41, 0x00, 0x0b],
);
/** Wie Close: die Adresse der Zeichen, mit denen ein Name geschrieben wird. */
const NAME = body(
  ...[0x20, 0x02, 0x28, 0x02, 0x10, 0x20, 0x05, 0x20, 0x02, 0x2c, 0x00, 0x1b, 0x41, 0x00, 0x48, 0x1b],
  ...[0x20, 0x01, 0x2d, 0x00, 0x00, 0x41, 0x7f, 0x73, 0x1a, 0x0b],
);
const exported = (name: string, kind: number, index: number) => [1, name.charCodeAt(0), kind, index];

const moduleWith = (...copies: number[][]) =>
  Uint8Array.of(
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, 3, 0x60, 0, 0, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 6, ...Array(6).fill(0x7f), 1, 0x7f),
    ...section(2, 1, 1, 0x65, 1, 0x66, 0, 0),
    ...section(3, copies.length + 1, ...copies.map(() => 1), 2),
    ...section(5, 1, 0, 1),
    ...section(7, 3, ...exported("m", 2, 0), ...exported("c", 0, 1), ...exported("n", 0, copies.length + 1)),
    ...section(10, copies.length + 1, ...copies.flat(), ...NAME),
    // Ein eigener Abschnitt, wie ihn Compiler anhängen, bleibt unberührt.
    ...section(0, 1, 0x78, 0x80, 0x01),
  );

type Exports = {
  m: WebAssembly.Memory;
  c: (string: number, makeBinary: number) => number;
  n: (...locals: number[]) => number;
};

const run = (wasm: Uint8Array<ArrayBuffer>) =>
  new WebAssembly.Instance(new WebAssembly.Module(wasm), { e: { f: () => {} } }).exports as Exports;

const patched = run(keepPdfStrings(moduleWith(COPIES, COPIES)));

/** Legt eine GString an und fragt, ob ihre Bytes kopiert werden. */
const copies = ({ c, m }: Exports, text: string, isHex = false, makeBinary = false) => {
  const view = new DataView(m.buffer);
  view.setUint8(64, isHex ? 1 : 0);
  view.setInt32(68, text.length, true);
  view.setInt32(72, 128, true);
  new Uint8Array(m.buffer, 128).set([...Array.from(text, (char) => char.charCodeAt(0)), 0]);
  return c(64, makeBinary ? 1 : 0) === 1;
};

describe("keepPdfStrings", () => {
  it.each([
    ["PDFDocEncoding", "C\xe4rl"],
    ["Akzente unter 0x20", "\x18"],
    ["Bytes mit einer Null", "a\0b"],
    ["ein Byte einer Kennung", "\xfe"],
    ["0x7F", "\x7f"],
  ])("kopiert die Bytes: %s", (_name, text) => {
    expect(copies(run(moduleWith(COPIES, COPIES)), text)).toBe(false);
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
    expect(copies(patched, "Carl", true)).toBe(true);
    expect(copies(patched, "Carl", false, true)).toBe(true);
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

  it("bricht ab, wenn x2t anders übersetzt ist", () => {
    expect(() => keepPdfStrings(moduleWith(COPIES))).toThrow("keep-pdf-strings.ts");
  });
});
