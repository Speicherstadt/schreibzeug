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
 * “Save as new PDF” writes its pages with the engine's drawingfile.wasm, which is built from the same code (#776).
 *
 * The WebAssembly is changed for the reasons in keep-pdf-strings.ts. A new build may be compiled differently: then
 * preparing the engine stops here. Remove a build here once it does it right (e2e/pdf-comment-author.spec.ts for x2t,
 * e2e/pdf-new-file-comments.spec.ts for drawingfile.wasm), otherwise find the place again.
 */

import { checkValid, type Place, replaceOnce } from "./wasm-places";

/** block; if ($old) break, where $old is what Get("T") found. */
const BLOCK = [0x02, 0x40];
const KEEP_OLD = [0x20, 0x03, 0x0d, 0x00];

/** SetT, by the file it stands in; the key "T" for Add, which follows, makes the place unique. */
const SET_T = {
  // Compiled into CPdfWriter::AddAnnotField: std::string("T") from the address of the "T".
  "x2t.wasm": {
    before: BLOCK,
    code: KEEP_OLD,
    after: [0x20, 0x05, 0x20, 0x00, 0x41, 0x08, 0x6a, 0x41, 0xba, 0xfb, 0x0e, 0x10],
  },
  // A function of its own: the "T" (0x54) and its NUL, written straight into the std::string at +8 of the stack frame.
  "drawingfile.wasm": {
    before: BLOCK,
    code: KEEP_OLD,
    after: [0x20, 0x02, 0x41, 0xd4, 0x00, 0x3b, 0x01, 0x08],
  },
} satisfies Record<string, Place>;

/** The module that replaces the author of an annotation instead of keeping the old one. */
export const writePdfAuthor = (
  wasm: Uint8Array<ArrayBuffer>,
  file: keyof typeof SET_T,
): Uint8Array<ArrayBuffer> =>
  checkValid(
    replaceOnce(
      wasm,
      SET_T[file],
      [],
      `${file} writes the author of an annotation differently now; check engine/scripts/write-pdf-author.ts.`,
    ),
    `${file} is broken after write-pdf-author.ts.`,
  );
