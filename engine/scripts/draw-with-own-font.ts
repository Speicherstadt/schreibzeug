/**
 * A PDF made a PDF/A must keep its text readable (#788).
 *
 * x2t cannot embed the Type 1 and CFF fonts of a PDF, among them the standard ones a PDF may leave out (Helvetica,
 * Times, Courier, …), and draws their glyphs as outlines. For that it opens the font again, by its name (core
 * PdfFile/PdfWriter.cpp CPdfWriter::DrawTextToRenderer: `LoadFontByName(m_oFont.GetName(), …)`). It finds one of the
 * fonts we hand it instead and draws the glyph numbers of the PDF's font with that: every letter became another one.
 *
 * Here it opens the file the font came from: `LoadFontFromFile(m_oFont.GetPath(), m_oFont.GetFaceIndex(), …)`, the next
 * function of CFontManager. Only numbers change: where in m_oFont (SrcWriter/States.h CFontState) the values stand, the
 * order of two arguments and the place in the table of functions.
 *
 * The WebAssembly is changed for the reasons in keep-pdf-strings.ts. A new x2t may be compiled differently: then
 * preparing the engine stops here. Remove this file once x2t does it right (e2e/pdf-a-fonts.spec.ts says so), otherwise
 * find the place again.
 */

/** A number as WebAssembly writes it (LEB128), in the two bytes all of these take. */
const leb2 = (value: number): number[] => [(value & 0x7f) | 0x80, value >> 7];

/** A std::wstring of `this`, copied to +40 of the stack frame $6; short ones stand in it, their length at +11. */
const copyString = (at: number): number[] => [
  ...[0x20, 0x00, 0x2c, 0x00, ...leb2(at + 11), 0x41, 0x00, 0x4e, 0x04, 0x40],
  ...[0x20, 0x06, 0x20, 0x00, 0x28, 0x02, ...leb2(at + 8), 0x36, 0x02, 0x30],
  ...[0x20, 0x06, 0x20, 0x00, 0x29, 0x02, ...leb2(at), 0x37, 0x03, 0x28],
  ...[0x0c, 0x01, 0x0b],
  ...[
    0x20,
    0x06,
    0x41,
    0x28,
    0x6a,
    0x20,
    0x00,
    0x28,
    0x02,
    ...leb2(at),
    0x20,
    0x00,
    0x28,
    0x02,
    ...leb2(at + 4),
  ],
];

/** f64 72, the resolution, stored at this place of the stack frame. */
const storeDpi = (at: number): number[] => [
  ...[0x20, 0x06, 0x42, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0xa9, 0xc0, 0x00, 0x37, 0x03, at],
];

/** The address of a value in the stack frame, as an argument. */
const argument = (at: number): number[] => [0x20, 0x06, 0x41, at, 0x6a, 0xad];

const SIZE = 0x20;
const NUMBER = 0x1c;

type Opening = {
  /** Where `this` holds the string and the number (style or face index). */
  string: number;
  number: number;
  /** The second and third argument, by their place in the stack frame. */
  order: [number, number];
  /** The function's place in the table of CFontManager. */
  method: number;
};

/** The call, with `drop` of its result; `call` is the function that copies a long string. */
const opening = ({ string, number, order, method }: Opening, call: number[]): number[] => [
  ...copyString(string),
  ...[0x10, ...call, 0x0b],
  ...[0x20, 0x06, 0x20, 0x00, 0x2b, 0x03, ...leb2(480), 0x39, 0x03, SIZE],
  ...[0x20, 0x06, 0x20, 0x00, 0x28, 0x02, ...leb2(number), 0x36, 0x02, NUMBER],
  ...storeDpi(0x10),
  ...storeDpi(0x08),
  ...[0x20, 0x07, 0xad],
  ...[0x28, ...order, 0x10, 0x08].flatMap(argument),
  ...Array.from({ length: 10 }, () => [0x42, 0x00]).flat(),
  ...[0x20, 0x07, 0x28, 0x02, 0x00, 0x28, 0x02, ...leb2(method), 0x11, 0x00, 0x00, 0xa7, 0x1a],
];

const BY_NAME: Opening = { string: 456, number: 496, order: [SIZE, NUMBER], method: 144 };
const FROM_FILE: Opening = { string: 468, number: 492, order: [NUMBER, SIZE], method: 148 };
/** std::wstring::__init_copy_ctor_external */
const COPY_LONG = [0xb6, 0x01];

/** x2t.wasm that draws the text of a PDF with the font it came with. */
export const drawWithOwnFont = (wasm: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const place = Buffer.from(opening(BY_NAME, COPY_LONG));
  const source = Buffer.from(wasm.buffer, wasm.byteOffset, wasm.byteLength);
  const found = source.indexOf(place);
  if (found < 0 || source.indexOf(place, found + 1) >= 0) {
    throw new Error(
      "x2t opens the fonts of a PDF differently now; check engine/scripts/draw-with-own-font.ts.",
    );
  }
  const patched = new Uint8Array(wasm);
  patched.set(opening(FROM_FILE, COPY_LONG), found);
  if (!WebAssembly.validate(patched)) throw new Error("x2t.wasm is broken after draw-with-own-font.ts.");
  return patched;
};
