import type { PdfAnswer, PdfAnswered, PdfAnsweredKind } from "./pdf-note-types";

/** `AscPDF`, so weit es Anmerkungen betrifft (pdf/src/defines.js, pdf/src/annotations). */
export type PdfAnnotationClasses = Record<`CAnnotation${PdfAnsweredKind}`, { prototype: PdfAnswered }> & {
  ANNOTATIONS_TYPES: Record<
    | "Text"
    | "FreeText"
    | "Highlight"
    | "Underline"
    | "Strikeout"
    | "Square"
    | "Circle"
    | "Line"
    | "Ink"
    | "Polygon"
    | "PolyLine",
    number
  >;
  /** pdf/src/defines.js */
  BORDER_TYPES: { solid: number };
  /** pdf/src/annotations/freeText.js */
  FREE_TEXT_INTENT_TYPE: { freeText: number };
  /** pdf/src/annotations/base.js: ein Datum der Datei („D:2026…“); null, wenn es nicht zu lesen ist. */
  ParsePDFDate(date: string | undefined): { getTime(): number | undefined } | null;
  /** pdf/src/annotations/text.js: der Prüfstatus einer Notiz, in der Datei selbst eine Antwort. */
  TEXT_ANNOT_STATE_MODEL: { Marked: number; Review: number };
  /** pdf/src/annotations/text.js: Notiz und Antwort; ohne Text meldet sie nichts. */
  CAnnotationText: { prototype: PdfAnswer };
  /** pdf/src/annotations/text.js: der Stand einer Notiz; „erledigt“ heißen Accepted und Completed. */
  TEXT_ANNOT_STATE: Record<"Accepted" | "Completed" | "None" | "Unknown", number>;
};
