import type { PdfAnswer, PdfAnswered, PdfAnsweredKind } from "./pdf-note-types";

/** pdf/src/annotations/base.js and ink.js: the calls an ink signature needs (pdf-signature.ts). */
export interface PdfAnnotation {
  SetBorderWidth(width: number): void;
  SetBorderStyle(style: number): void;
  /** RGB from 0 to 1. */
  SetBorderColor(rgb: number[]): void;
  /** Ink only: the strokes as flat [x, y, x, y, …] in page points from the top left. */
  SetInkPoints(paths: number[][]): void;
}

/**
 * Eine angeklickte Anmerkung. `IsInTextBox` heißt nur beim Textfeld (`IsFreeText`), dass es zum Tippen offen
 * ist (pdf/src/annotations/freeText.js); Formen erben eine andere Fassung (pdf/src/drawings/drawingPrototype.js),
 * Notizen keine.
 */
export interface PdfClickedAnnotation {
  IsTextMarkup(): boolean;
  IsFreeText(): boolean;
  IsInTextBox?(): boolean;
  GetContents(): string | undefined;
}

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
  /** pdf/src/annotations/circle.js: der wolkige Rand (`BE`) durch diese Punkte; ohne Punkte eine Ellipse. */
  generateCloudyGeometry(points: Array<{ x: number; y: number }> | undefined, ...rest: unknown[]): unknown;
  /** pdf/src/document.js: hängt eine Antwort aus der Datei an ihre Anmerkung. */
  ReadAnnotReplyJSON(
    answered: PdfAnswered,
    reply: {
      Contents?: string;
      State?: number;
      StateModel?: number;
      rect?: Record<"x1" | "y1" | "x2" | "y2", number>;
    },
  ): void;
};
