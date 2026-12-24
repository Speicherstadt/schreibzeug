import type { PdfSelection } from "./pdf-types";

/**
 * Lässt die Engine nicht nach der Lage eines ausgewählten Formularfelds fragen. Wer in ein Feld tippt,
 * wählt es aus (pdf/src/GraphicObjects.js handleTextHit), aber anders als Notizen und Formen hat es
 * keine Matrix (`transform`). Nach einem langen Druck mit kleiner Bewegung fragt sie trotzdem danach,
 * um ein Menü zu platzieren (common/Scrolls/mobileTouchManagerBase.js GetContextMenuPosition): Der
 * Fehler, den niemand fing, stellte sie auf „nur ansehen“ (#340). Ohne Antwort nimmt sie die Stelle
 * des Cursors, die sie davor bestimmt. Alle anderen Abfragen lassen ein offenes Feld selbst aus
 * (common/Drawings/CommonController.js getSelectedObjectsBounds, getTargetDocContent).
 */
export const skipBoundsOfFields = (selection: PdfSelection): void => {
  const boundsOf = selection.getSelectedObjectsBounds;
  selection.getSelectedObjectsBounds = (inText) =>
    selection.selectedObjects.some(({ transform }) => !transform) ? null : boundsOf.call(selection, inText);
};
