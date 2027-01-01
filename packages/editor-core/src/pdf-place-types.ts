/** Oben links, oben rechts, unten links, unten rechts, je x und y (pdf/src/file.js). */
export type PdfQuad = [number, number, number, number, number, number, number, number];

/** Ein Feld oder eine Anmerkung auf einer Seite (pdf/src/forms/base/base.js, annotations/base.js). */
export interface PdfPlaced {
  /** Links, oben, rechts, unten, in den Maßen der Seite. */
  GetRect(): [left: number, top: number, right: number, bottom: number];
  GetPage(): number;
}

/** Die Seitenvorschau (pdf/src/thumbnails.js `CDocument`); Maße in Gerätepixeln. */
export interface PdfThumbnails {
  /** Ob zuletzt in sie geklickt wurde. */
  isInFocus?: boolean;
  scrollY: number;
  getSelectedPages(): number[];
  getDrawingPage(page: number): { pageRect: { x: number; y: number } } | null;
}
