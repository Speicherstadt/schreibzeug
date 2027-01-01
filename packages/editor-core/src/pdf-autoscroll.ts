import type { PdfViewer } from "./pdf-types";

/**
 * Beim Markieren rollt die Engine alle 20 ms weiter, solange die Maus neben den Seiten ist
 * (pdf/src/viewer.js onMouseDownEpsilon, selectWheel). Nach einem Doppel- oder Dreifachklick beendet sie
 * das nicht: onMouseUp kehrt vor dem clearInterval zurück. Danach rutschte die vergrößerte Seite weg,
 * sobald die Maus über die Seitenvorschau fuhr. Deshalb rollt es nur, solange die Taste gedrückt ist.
 */
export const scrollOnlyWhileMarking = (viewer: Pick<PdfViewer, "isMouseDown" | "selectWheel">): void => {
  const scroll = viewer.selectWheel;
  viewer.selectWheel = () => {
    if (viewer.isMouseDown) scroll();
  };
};
