import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Lässt Entf, Rücktaste, Pos1 und Ende auch in einem Feld wirken, in das man mit Tab oder Umschalt+Tab kam.
 * Die Engine sucht dafür das Textziel der Auswahl (pdf/src/GraphicObjects.js `remove`, pdf/src/viewer.js
 * onKeyDown). Ein Klick setzt es, Tab macht das Feld nur zum aktiven (pdf/src/document.js SelectNextForm,
 * SelectPrevForm); die Pfeiltasten nehmen gleich das aktive Feld.
 *
 * Das Ziel gilt nur, solange die Taste wirkt. Bliebe es gesetzt, holte die Engine zu zweit wie nach einem
 * Klick für jede Taste eine Sperre und verlöre bei gewöhnlicher Verzögerung Zeichen, die sie heute nach Tab
 * nicht verliert (#335).
 */
export const editFieldAfterTab = ({ AscPDF }: Pick<PdfWindow, "AscPDF">, api: PdfEngineApi): void => {
  const doc = api.getPDFDoc();
  const withTarget = <T>(act: () => T): T => {
    const field = doc.activeForm;
    const { selection } = doc.GetController();
    const { text, combobox } = AscPDF.FIELD_TYPES;
    if (selection.textSelection || !field || ![text, combobox].includes(field.GetType())) return act();
    selection.textSelection = field;
    try {
      return act();
    } finally {
      selection.textSelection = null;
    }
  };

  // Nicht um die ganze Taste wie unten: Am Ende ihres Schritts holte die Engine die Sperre.
  const remove = doc.Remove;
  doc.Remove = (direction, isWord) => withTarget(() => remove.call(doc, direction, isWord));

  const onKeyDown = api.onKeyDown;
  api.onKeyDown = (event) =>
    event.key === "Home" || event.key === "End"
      ? withTarget(() => onKeyDown.call(api, event))
      : onKeyDown.call(api, event);
};
