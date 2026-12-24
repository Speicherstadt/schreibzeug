import type { PdfSelection } from "./pdf-types";

/**
 * Lässt die Engine nicht nach der Lage einer Auswahl fragen, die keine hat: Formularfelder, Notizen,
 * Markierungen und Schwärzungen haben anders als Formen und Textfelder keine Matrix (`transform`;
 * pdf/src/annotations/text.js, highlights.js). Nach einem langen Druck mit kleiner Bewegung fragt sie
 * trotzdem danach, um ein Menü zu platzieren, auch in einem offenen Feld, das sonst ausgenommen ist
 * (common/Scrolls/mobileTouchManagerBase.js GetContextMenuPosition, common/Drawings/CommonController.js
 * getSelectedObjectsBounds): Der Fehler, den niemand fing, stellte sie auf „nur ansehen“ (#340). Ohne
 * Antwort nimmt sie die Stelle des Cursors, die sie davor bestimmt.
 */
export const skipBoundsWithoutPlace = (selection: PdfSelection): void => {
  const boundsOf = selection.getSelectedObjectsBounds;
  selection.getSelectedObjectsBounds = (inText) =>
    selection.selectedObjects.some(({ transform }) => !transform) ? null : boundsOf.call(selection, inText);
};
