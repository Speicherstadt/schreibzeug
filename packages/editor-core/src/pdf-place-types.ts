/** Oben links, oben rechts, unten links, unten rechts, je x und y (pdf/src/file.js). */
export type PdfQuad = [number, number, number, number, number, number, number, number];

/** Ein Feld oder eine Anmerkung auf einer Seite (pdf/src/forms/base/base.js, annotations/base.js). */
export interface PdfPlaced {
  /** Links, oben, rechts, unten, in den Maßen der Seite. */
  GetRect(): [left: number, top: number, right: number, bottom: number];
  GetPage(): number;
}

/** Ein Formularfeld (pdf/src/forms/base/base.js); was es kann, solange es ausgefüllt wird. */
export interface PdfField extends PdfPlaced {
  IsInForm(): boolean;
  GetType(): number;
  IsPassword?(): boolean;
  /** Ob beim Verlassen zu übernehmen ist, was im Feld steht (pdf/src/forms/base/base.js). */
  IsNeedCommit(): boolean;
  /** Zeigt wieder den Wert des Felds; danach ist nichts mehr zu übernehmen. */
  UndoNotAppliedChanges(): void;
  SetNeedCommit(isNeeded: boolean): void;
  /** Nur in Textfeldern und Auswahlfeldern zum Tippen. */
  canBeginCompositeInput(): boolean;
}

/** Eine Anmerkung (pdf/src/annotations/base.js), `IsInTextBox` nur beim Textfeld (freeText.js). */
export interface PdfAnnot extends PdfPlaced {
  IsTextMarkup(): boolean;
  IsFreeText(): boolean;
  IsInTextBox?(): boolean;
  GetContents(): string | undefined;
}

/** Die Seitenvorschau (pdf/src/thumbnails.js `CDocument`); Maße in Gerätepixeln. */
export interface PdfThumbnails {
  /** Ob zuletzt in sie geklickt wurde. */
  isInFocus?: boolean;
  scrollY: number;
  getSelectedPages(): number[];
  getDrawingPage(page: number): { pageRect: { x: number; y: number } } | null;
}
