import type { EngineCommentData } from "./engine-types";
import type { PdfAnswer, PdfAnswered, PdfAnsweredKind } from "./pdf-note-types";
import type { PdfPlaced } from "./pdf-place-types";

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
export interface PdfClickedAnnotation extends PdfPlaced {
  IsTextMarkup(): boolean;
  IsFreeText(): boolean;
  IsLink(): boolean;
  IsInTextBox?(): boolean;
  GetContents(): string | undefined;
  GetAscCommentData(): EngineCommentData | undefined;
  GetId(): string;
  /** Ob ihr Text der Kommentar ist (PdfAnswered). */
  IsUseContentAsComment(): boolean;
}

/** Ein Textfeld, das zum Tippen offen ist (pdf/src/annotations/freeText.js). */
export interface PdfOpenTextBox {
  /** Verlässt es und übernimmt seinen Text, wenn er sich geändert hat. */
  Blur(): void;
  /** Öffnet oder schließt es zum Tippen, ohne etwas zu übernehmen; dabei beginnt oder endet sein Verlauf. */
  SetInTextBox(isOpen: boolean): void;
  /** Falsch, wenn jemand es oder seine Seite entfernt hat. */
  IsUseInDocument(): boolean;
  /** Ersetzt den Text durch den, der gilt. */
  private_UpdateRichContent(): void;
  GetDocContent(): {
    IsSelectedAll(): boolean;
    SelectAll(): void;
    MoveCursorToEndPos(select: boolean): void;
  };
}

/** pdf/src/annotations/freeText.js: ein Textfeld zum Anmerken (pdf-text-box.ts). */
export interface PdfTextBox {
  /** Verlässt es und übernimmt seinen Text. */
  Blur(): void;
  /** Ein Doppelklick öffnet es zum Tippen. */
  onMouseUp(x: number, y: number, mouse: object): void;
  GetDocContent(): { GetSelectedText(clear: boolean, options: { ParaSeparator: string }): string };
}

/** `AscPDF`, so weit es Anmerkungen betrifft (pdf/src/defines.js, pdf/src/annotations). */
export type PdfAnnotationClasses = Record<`CAnnotation${PdfAnsweredKind}`, { prototype: PdfAnswered }> & {
  CAnnotationFreeText: { prototype: PdfTextBox };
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
