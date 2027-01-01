/** slide/Editor/Format/Presentation.js `CPresentation`, was beim Verschieben von Folien läuft. */
export type SlideMoves = {
  Slides: { removeComment?: (id: string, isForced: boolean) => void }[];
  /** Strg+Pfeil, mit Umschalt an den Anfang oder ans Ende. */
  moveSlides(indexes: number[], to: number): void;
  /** Das Ziehen in der Folienliste. */
  shiftSlides(to: number, indexes: number[], isCopy?: boolean): number | undefined;
};

/**
 * Verschobene Folien behalten ihre Kommentare (#569). Die Engine nimmt eine Folie dafür heraus und setzt
 * dieselbe wieder ein. Beim Herausnehmen löscht sie jeden Kommentar als eigene Änderung (`removeSlideByObject`),
 * beim Einsetzen kennt sie sie nicht mehr: Sie wären weg, auch bei den anderen und in der Datei.
 */
export const keepCommentsOfMovedSlides = (presentation: SlideMoves): void => {
  const { moveSlides, shiftSlides } = presentation;
  const withKeptComments = <R>(move: () => R): R => {
    const slides = [...presentation.Slides];
    for (const slide of slides) slide.removeComment = () => {};
    try {
      return move();
    } finally {
      // Danach gilt wieder die Methode der Engine, vom Prototyp: Eine gelöschte Folie nimmt ihre Kommentare mit.
      for (const slide of slides) delete slide.removeComment;
    }
  };
  presentation.moveSlides = (...move) => withKeptComments(() => moveSlides.apply(presentation, move));
  presentation.shiftSlides = (...move) => withKeptComments(() => shiftSlides.apply(presentation, move));
};
