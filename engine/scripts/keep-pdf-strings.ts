/**
 * Saving a PDF must not change its texts (#623).
 *
 * When x2t saves a PDF, it copies the objects it changes from the old file: the document information, the
 * catalog, the page, a note, a field. A string in parentheses that is neither UTF-16 nor UTF-8 by its mark is read as
 * PDFDocEncoding, turned into UTF-8 and written as these bytes, still as PDFDocEncoding (core
 * PdfFile/PdfEditor.cpp DictToCDictObject and DictToCDictObject2: `new CStringObject(sValue, !s->isPDFDocEncoding())`):
 * "ä" becomes "Ã¤", with every save once more, and what was no text at all (the /ID of the file, the colours of an
 * /Indexed colour space) is lost. Strings in hexadecimal it copies byte for byte (`str->isBinary()`).
 *
 * Both functions now ask `keepsBytes` instead of `isBinary()`, so that these strings are copied too. Text in ASCII and
 * with a mark is handled as before: it was right, and x2t itself reads some of it (`object_type_STRING`).
 *
 * One string x2t does read: the program that wrote the file (/Producer), which it enters as /Creator before it puts
 * itself there (SrcWriter/Document.cpp AddToFile, Info.cpp GetInfo: only `object_type_STRING`). "Microsoft® Word" would
 * be lost, so it stays a text (`keepsBytesOf`); its own entry is written anew in any case.
 *
 * `CPdfEditor::Close` writes the names of link targets anew after a redaction; they must stay equal to those in the
 * links, or the links lead nowhere, so they are copied as well (`nameBytes`).
 *
 * “Save as new PDF” writes its pages with the engine's drawingfile.wasm instead, which is built from the same code
 * (#776). There only DictToCDictObject2 matters: PdfEditor.cpp `SplitPages` copies the pages and the form with it and
 * leaves out the document information. DictToCDictObject would only copy a form field none of whose boxes is on these
 * pages (`EditWidgets`), and `Close` is never called with a file. Text with a mark stays a text there as well: the name
 * of a field from an appended PDF gets an ending (`SplitPages`, `ChangeFullNameParent`), which a string of bytes takes as
 * ASCII, and that garbles UTF-16.
 *
 * The WebAssembly is changed here because both files come built and ONLYOFFICE has the same lines in its `master`.
 * A new build may be compiled differently: then preparing the engine stops here. Remove a build here once it does it
 * right (e2e/pdf-strings.spec.ts says so, for both), otherwise find the places again.
 */
import { checkValid, type Place, replaceOnce } from "./wasm-places";

/** xpdf's GString as both are compiled: bBinary at +0, length at +4, the characters at +8, with a NUL behind them. */
const KEEPS_BYTES = [
  ...[0x01, 0x03, 0x7f], // (func (param $string i32) (result i32) (local $chars i32) (local $i i32) (local $c i32)
  // if ($string.isBinary) return 1
  ...[0x20, 0x00, 0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x04, 0x40, 0x41, 0x01, 0x0f, 0x0b],
  ...[0x20, 0x00, 0x28, 0x02, 0x08, 0x21, 0x01], // $chars = $string.chars
  // if it starts with FE FF, FF FE or EF BB BF (TextString::insert) return 0
  ...[0x20, 0x01, 0x2f, 0x00, 0x00, 0x22, 0x03, 0x41, 0xfe, 0xff, 0x03, 0x46],
  ...[0x20, 0x03, 0x41, 0xff, 0xfd, 0x03, 0x46, 0x72],
  ...[
    0x20, 0x03, 0x41, 0xef, 0xf7, 0x02, 0x46, 0x20, 0x01, 0x2d, 0x00, 0x02, 0x41, 0xbf, 0x01, 0x46, 0x71,
    0x72,
  ],
  ...[0x04, 0x40, 0x41, 0x00, 0x0f, 0x0b],
  ...[0x03, 0x40], // loop
  // if ($i >= $string.length) return 0
  ...[0x20, 0x02, 0x20, 0x00, 0x28, 0x02, 0x04, 0x4e, 0x04, 0x40, 0x41, 0x00, 0x0f, 0x0b],
  ...[0x20, 0x01, 0x20, 0x02, 0x6a, 0x2d, 0x00, 0x00, 0x21, 0x03], // $c = $chars[$i]
  ...[0x20, 0x02, 0x41, 0x01, 0x6a, 0x21, 0x02], // $i += 1
  // continue while $c is 01–17 or 20–7E: there PDFDocEncoding and UTF-8 are the same (ISO 32000-1, D.2)
  ...[0x20, 0x03, 0x41, 0x01, 0x6b, 0x41, 0x17, 0x49, 0x20, 0x03, 0x41, 0x20, 0x6b, 0x41, 0xdf, 0x00, 0x49],
  ...[0x72, 0x0d, 0x00, 0x0b],
  ...[0x41, 0x01, 0x0b], // return 1
];

/**
 * In `Close`, for its stack frame and the TextString of a name: the bytes of the name as the file has them when it is
 * PDFDocEncoding (TextString: bPDFDocEncoding at +0), else its text in UTF-8 as before (the std::string at +16; the
 * name's GString is at +56).
 */
const NAME_BYTES = [
  ...[0x00, 0x20, 0x01, 0x2d, 0x00, 0x00, 0x04, 0x7f], // if ($text.isPDFDocEncoding)
  ...[0x20, 0x00, 0x28, 0x02, 0x38, 0x28, 0x02, 0x08, 0x05],
  ...[
    0x20, 0x00, 0x28, 0x02, 0x10, 0x20, 0x00, 0x41, 0x10, 0x6a, 0x20, 0x00, 0x2c, 0x00, 0x1b, 0x41, 0x00,
    0x48, 0x1b,
  ],
  ...[0x0b, 0x0b],
];

/**
 * In DictToCDictObject, for a string and its key (a std::string: up to ten characters stand in it, their number at
 * +11): isBinary, as before, for /Producer, else keepsBytes.
 */
const keepsBytesOf = (keepsBytes: number): number[] => [
  0x00, // no locals
  // if the eight characters are "Producer" and there are no more
  ...[0x20, 0x01, 0x29, 0x00, 0x00],
  ...[0x42, 0xd0, 0xe4, 0xbd, 0xa3, 0xd6, 0xee, 0xd8, 0xb2, 0xf2, 0x00, 0x51],
  ...[0x20, 0x01, 0x2d, 0x00, 0x0b, 0x41, 0x08, 0x46, 0x71, 0x04, 0x7f],
  ...[0x20, 0x00, 0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x05], // $string.isBinary, else
  ...[0x20, 0x00, 0x10, ...leb(keepsBytes), 0x0b, 0x0b],
];

const TYPE_SECTION = 1;
const FUNCTION_SECTION = 3;
const CODE_SECTION = 10;

/** A number as WebAssembly writes it (LEB128). */
const leb = (value: number): number[] =>
  value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...leb(value >>> 7)];

/** The same in exactly three bytes, so that a call always takes the same room. */
const leb3 = (value: number): number[] => [(value & 0x7f) | 0x80, ((value >> 7) & 0x7f) | 0x80, value >> 14];

const readLeb = (bytes: Uint8Array, at: number): { value: number; end: number } => {
  const length = bytes.subarray(at).findIndex((byte) => byte < 0x80) + 1;
  const value = bytes.subarray(at, at + length).reduceRight((sum, byte) => sum * 128 + (byte & 0x7f), 0);
  return { value, end: at + length };
};

/** The functions added, by their index. */
type Added = { keepsBytes: number; nameBytes: number; keepsBytesOf: number };

type Redirected = Place & { replacement: (added: Added) => number[] };

const callKeepsBytes = (added: Added) => [0x10, ...leb3(added.keepsBytes), 0x45];

/** if (!bMakeBinary) { if (!str->isBinary()) break; }, with the number of the parameter bMakeBinary */
const copying = (makeBinary: number): Place => ({
  before: [0x20, makeBinary, 0x45, 0x04, 0x40, 0x20, 0x00],
  code: [0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x45],
  after: [0x0d, 0x01, 0x0b, 0x20, 0x00, 0x28, 0x02, 0x04],
});

type Build = {
  /** The functions to add; keepsBytes comes first, its index is known. */
  functions: (keepsBytes: number) => { parameters: 1 | 2; body: number[] }[];
  places: Redirected[];
};

const BUILDS = {
  "x2t.wasm": {
    functions: (keepsBytes) => [
      { parameters: 1, body: KEEPS_BYTES },
      { parameters: 2, body: NAME_BYTES },
      { parameters: 2, body: keepsBytesOf(keepsBytes) },
    ],
    places: [
      {
        // DictToCDictObject; the key is its parameter 2
        ...copying(3),
        replacement: (added) => [0x20, 0x02, 0x10, ...leb3(added.keepsBytesOf), 0x45],
      },
      {
        // DictToCDictObject2
        ...copying(7),
        replacement: callKeepsBytes,
      },
      {
        // Close: sName.c_str(), before !s->isPDFDocEncoding()
        before: [],
        code: [
          ...[0x20, 0x02, 0x28, 0x02, 0x10, 0x20, 0x05, 0x20, 0x02, 0x2c, 0x00, 0x1b, 0x41, 0x00, 0x48],
          0x1b,
        ],
        after: [0x20, 0x01, 0x2d, 0x00, 0x00, 0x41, 0x7f, 0x73],
        replacement: (added) => [0x20, 0x02, 0x20, 0x01, 0x10, ...leb3(added.nameBytes)],
      },
    ],
  },
  "drawingfile.wasm": {
    functions: () => [{ parameters: 1, body: KEEPS_BYTES }],
    places: [
      {
        // DictToCDictObject2: if (!bMakeBinary && !str->isBinary()) break, with bMakeBinary in 7 and str in 9
        before: [0x02, 0x40, 0x02, 0x40, 0x20, 0x07, 0x0d, 0x00, 0x20, 0x09],
        code: [0x2d, 0x00, 0x00, 0x41, 0x01, 0x71, 0x45],
        after: [0x0d, 0x01, 0x0b, 0x20, 0x09, 0x28, 0x02, 0x04],
        replacement: callKeepsBytes,
      },
    ],
  },
} satisfies Record<string, Build>;

type Section = { id: number; content: Uint8Array };

const sectionsOf = (wasm: Uint8Array, at = 8): Section[] => {
  const id = wasm[at];
  if (id === undefined) return [];
  const { value, end } = readLeb(wasm, at + 1);
  return [{ id, content: wasm.subarray(end, end + value) }, ...sectionsOf(wasm, end + value)];
};

/** How many entries a section has. */
const countOf = (sections: Section[], id: number): number => {
  const section = sections.find((each) => each.id === id);
  if (!section) throw new Error(`The WebAssembly has no section ${id}.`);
  return readLeb(section.content, 0).value;
};

const withEntries = ({ id, content }: Section, entries: number[][]): Section => {
  if (entries.length === 0) return { id, content };
  const { value, end } = readLeb(content, 0);
  return {
    id,
    content: Buffer.concat([
      Buffer.from(leb(value + entries.length)),
      content.subarray(end),
      Buffer.from(entries.flat()),
    ]),
  };
};

/** The module with the functions added, and called where strings of a PDF are copied. */
export const keepPdfStrings = (
  wasm: Uint8Array<ArrayBuffer>,
  file: keyof typeof BUILDS,
): Uint8Array<ArrayBuffer> => {
  const build: Build = BUILDS[file];
  const sections = sectionsOf(wasm);
  const imported = WebAssembly.Module.imports(new WebAssembly.Module(wasm)).filter(
    ({ kind }) => kind === "function",
  ).length;
  const types = countOf(sections, TYPE_SECTION);
  const next = imported + countOf(sections, FUNCTION_SECTION);
  const functions = build.functions(next);
  const added: Record<number, number[][]> = {
    // (i32) → i32 and (i32, i32) → i32
    [TYPE_SECTION]: [
      [0x60, 0x01, 0x7f, 0x01, 0x7f],
      [0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f],
    ],
    [FUNCTION_SECTION]: functions.map(({ parameters }) => leb(types + parameters - 1)),
    [CODE_SECTION]: functions.map(({ body }) => [...leb(body.length), ...body]),
  };
  const written = sections.map((section) => {
    const { id, content } = withEntries(section, added[section.id] ?? []);
    return [Buffer.from([id, ...leb(content.length)]), content];
  });
  const extended = new Uint8Array(Buffer.concat([wasm.subarray(0, 8), ...written.flat()]));
  const indices = { keepsBytes: next, nameBytes: next + 1, keepsBytesOf: next + 2 };
  const moved = `${file} copies the strings of a PDF differently now; check engine/scripts/keep-pdf-strings.ts.`;
  const patched = build.places.reduce(
    (module, { replacement, ...place }) => replaceOnce(module, place, replacement(indices), moved),
    extended,
  );
  return checkValid(patched, `${file} is broken after keep-pdf-strings.ts.`);
};
