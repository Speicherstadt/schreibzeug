/**
 * Saving a comment in a PDF must also save who wrote it (#748).
 *
 * A note, marker or shape has one author (/T, ISO 32000-1, table 170). The engine hands x2t the new one together with
 * the new text (sdkjs pdf/src/annotations/base.js EditCommentData, WriteToBinaryBase2), but x2t writes it only where
 * the file has none (core PdfFile/SrcWriter/Annotation.cpp CMarkupAnnotation::SetT: `if (!Get("T")) Add("T", …)`), while
 * it replaces the text (SetContents). So the comment stood under the name of whoever had drawn the shape.
 *
 * Here the condition is taken out; `Add` replaces an entry that is there (SrcWriter/Objects.cpp CDictObject::Add). The
 * form fields' /T, their name, is written elsewhere (CWidgetAnnotation::SetT).
 *
 * The WebAssembly is changed for the reasons in keep-pdf-strings.ts. A new x2t may be compiled differently: then
 * preparing the engine stops here. Remove this file once x2t does it right (e2e/pdf-comment-author.spec.ts says so),
 * otherwise find the place again.
 */

/** SetT, compiled into CPdfWriter::AddAnnotField; $old is what Get("T") found. */
const BLOCK = [0x02, 0x40];
/** if ($old) break */
const KEEP_OLD = [0x20, 0x03, 0x0d, 0x00];
/** std::string("T") for Add: the address of the "T" makes the place unique. */
const KEY = [0x20, 0x05, 0x20, 0x00, 0x41, 0x08, 0x6a, 0x41, 0xba, 0xfb, 0x0e, 0x10];

const NOP = 0x01;

/** x2t.wasm that replaces the author of an annotation instead of keeping the old one. */
export const writePdfAuthor = (wasm: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const place = Buffer.from([...BLOCK, ...KEEP_OLD, ...KEY]);
  const source = Buffer.from(wasm.buffer, wasm.byteOffset, wasm.byteLength);
  const found = source.indexOf(place);
  if (found < 0 || source.indexOf(place, found + 1) >= 0) {
    throw new Error(
      "x2t writes the author of an annotation differently now; check engine/scripts/write-pdf-author.ts.",
    );
  }
  const start = found + BLOCK.length;
  const patched = new Uint8Array(wasm).fill(NOP, start, start + KEEP_OLD.length);
  if (!WebAssembly.validate(patched)) throw new Error("x2t.wasm is broken after write-pdf-author.ts.");
  return patched;
};
