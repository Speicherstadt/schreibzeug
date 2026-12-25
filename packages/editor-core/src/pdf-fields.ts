import type { PdfEngineApi } from "./pdf-types";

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
export const editFieldAfterTab = (api: PdfEngineApi): void => {
  const doc = api.getPDFDoc();
  // Dieselbe Frage stellt die Engine beim Tippen (pdf/src/document.js getTextController). In einem gesperrten Feld
  // und einer festen Auswahl gehören Strg+Pos1 und Strg+Ende weiter den Seiten.
  const typedField = () => (doc.activeForm?.IsCanEditText() ? doc.activeForm : null);
  const withTarget = <T>(act: () => T): T => {
    const field = typedField();
    const { selection } = doc.GetController();
    if (selection.textSelection || !field) return act();
    selection.textSelection = field;
    try {
      return act();
    } finally {
      selection.textSelection = null;
    }
  };

  /**
   * Das Feld ist leer, oder vor der Schreibmarke steht nichts oder dahinter. Dort zu löschen, sperrte den
   * Editor (pdf/src/forms/text.js DoKeystrokeAction): Ein nie ausgefülltes Feld hat keinen Wert, in dem die
   * Engine mit Strg nach dem Wortanfang suchen könnte, und am Ende eines Felds mit Eingabeprüfung, etwa für ein
   * Datum, zählt sie über den Text hinaus. Eine leere Markierung, etwa nach Umschalt+Pos1 am Anfang, verdeckte
   * die Schreibmarke.
   */
  const isNothingToRemove = (direction: number) => {
    const content = typedField()?.GetDocContent();
    if (!content) return false;
    if (content.IsSelectionEmpty()) content.RemoveSelection();
    const isAtEdge = direction < 0 ? content.IsCursorAtBegin() : content.IsCursorAtEnd();
    return isAtEdge || content.getAllText() === "";
  };

  // Nicht um die ganze Taste wie unten: Ihr Schritt merkte sich das Ziel, und Rückgängig setzte es dauerhaft.
  const remove = doc.Remove;
  doc.Remove = (direction, isWord) => {
    if (!isNothingToRemove(direction)) withTarget(() => remove.call(doc, direction, isWord));
  };

  const onKeyDown = api.onKeyDown;
  api.onKeyDown = (event) =>
    event.key === "Home" || event.key === "End"
      ? withTarget(() => onKeyDown.call(api, event))
      : onKeyDown.call(api, event);
};
